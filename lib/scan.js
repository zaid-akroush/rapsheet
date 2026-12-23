import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { isRelevant, read } from './agents.js';
import { chargesForTool } from './charges.js';

const MASKS = [
  [/\b(sk-[\w-]{4}|gh[pousr]_|github_pat_|xox[a-z]-|AKIA|AIza|glpat-|npm_)[\w-]{8,}/g, '$1••••'],
  [/\b(Bearer|Basic)\s+[\w.+/=-]{8,}/gi, '$1 ••••'],
  [/(:\/\/[^\s:/@]+:)[^\s@]+@/g, '$1••••@'],
  [/(\b\w*(?:key|token|secret|passw(?:or)?d|pwd)\w*["']?(?:=|\s*:\s*))("[^"]*"|'[^']*'|[^\s"'&;]+)/gi, '$1••••'],
  [/(\b(?:mysql|mariadb|mysqldump)\b.*?\s-p)[^\s]+/g, '$1••••'],
  [/(\bcurl\b.*?\s(?:-u|--user)[\s=]*[^\s:]+:)\S+/g, '$1••••'],
  [/((?<!\S)--?(?:password|token|secret|api-key)\s+)\S+/gi, '$1••••'],
];

// Log text is untrusted: hide secrets, and drop control characters that could drive the terminal.
export function clean(text) {
  const masked = MASKS.reduce((t, [re, to]) => t.replace(re, to), text);
  return masked.replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
}

// Antigravity writes the same steps to several files. Only transcript_full.jsonl is complete.
const ANTIGRAVITY_COPY = /[\\/]logs[\\/](transcript\.jsonl|chunks[\\/].+)$/;

export function findLogs(root) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; } // gone or not ours to read
  return entries.flatMap((e) => {
    const full = path.join(root, e.name);
    if (e.isDirectory()) return findLogs(full);
    return e.isFile() && /\.jsonl(\.zst)?$/.test(e.name) && !ANTIGRAVITY_COPY.test(full) ? [full] : [];
  });
}

// Gemini CLI keeps the project folder in a file next to its chats.
function geminiProject(file) {
  for (const up of ['..', '../..']) { // subagent chats sit one folder deeper
    try { return fs.readFileSync(path.join(path.dirname(file), up, '.project_root'), 'utf8').trim() || undefined; } catch { /* not here */ }
  }
  return undefined;
}

// Codex compresses old sessions. Node can only unpack them from version 22.15.
function open(file) {
  const raw = fs.createReadStream(file);
  if (!file.endsWith('.zst')) return raw;
  const unpacked = zlib.createZstdDecompress();
  raw.on('error', (error) => unpacked.destroy(error)); // pipe() does not pass errors on
  return raw.pipe(unpacked);
}

export async function scan(roots, { since = 0, saved = new Map(), onlyNew = false } = {}) {
  const seen = new Map(); // keyed by tool call id, because resumed sessions repeat old calls
  const denied = new Set();
  let skipped = 0;

  for (const file of [roots].flat().flatMap(findLogs)) {
    if (file.endsWith('.zst') && !zlib.createZstdDecompress) { skipped++; continue; }
    let lineNumber = 0, input, cwd = geminiProject(file), projectDir = cwd, session = file;
    try {
      if (fs.statSync(file).mtimeMs < since) continue;
      input = open(file);
      input.on('error', () => {}); // checked below, once the lines run out
      for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
        lineNumber++;
        if (!isRelevant(line) && (projectDir || !line.includes('"cwd"'))) continue;
        let entry, event;
        try { entry = JSON.parse(line); event = read(entry); } catch { continue; } // cut off mid-line, or not a shape we know
        cwd = event.cwd ?? cwd;
        projectDir ??= cwd;
        session = event.session ?? session;
        for (const id of event.denied) denied.add(id);
        for (const [i, { id: ownId, step, actions }] of event.calls.entries()) {
          const id = ownId ?? `${file}#${step ?? `line ${lineNumber}.${i}`}`;
          const time = Date.parse(event.time ?? entry.timestamp);
          if (seen.has(id) || !(time >= since)) continue;
          seen.set(id, { time, session, agent: event.agent, offences: actions.flatMap((a) => chargesForTool(a.tool, a.input, a.cwd ? path.resolve(cwd ?? '/unknown', a.cwd) : cwd, projectDir).map(({ charge, evidence, hidden }) => ({
            charge, time, ...(hidden && { hidden }), agent: event.agent, tool: a.tool, project: clean(path.basename(projectDir ?? '')), evidence: clean(evidence),
          }))) });
        }
      }
      if (input.errored) throw input.errored;
    } catch { skipped++; } // unreadable or damaged file: report it, keep going
  }

  for (const [id, call] of seen) call.offences = call.offences.map((o) => ({ ...o, stopped: denied.has(id) }));
  const record = new Map([...saved, ...seen]); // a fresh reading replaces the saved one
  const calls = [...record].filter(([id, call]) => call.time >= since && !(onlyNew && saved.has(id))).map(([, call]) => call);
  const times = calls.map((c) => c.time).sort((a, b) => a - b);
  const result = {
    agents: [...new Set(calls.map((c) => c.agent))].sort(),
    offences: calls.flatMap((c) => c.offences).sort((a, b) => b.time - a.time),
    calls: calls.length,
    sessions: new Set(calls.map((c) => c.session)).size,
    first: times[0] ?? null,
    last: times.at(-1) ?? null,
    skipped,
  };
  return { ...result, record };
}

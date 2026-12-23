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

export function findLogs(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.jsonl(\.zst)?$/.test(e.name))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

// Codex compresses old sessions. Node can only unpack them from version 22.15.
function open(file) {
  const raw = fs.createReadStream(file);
  return file.endsWith('.zst') ? raw.pipe(zlib.createZstdDecompress()) : raw;
}

export async function scan(roots, { since = 0, saved = new Map(), onlyNew = false } = {}) {
  const seen = new Map(); // keyed by tool call id, because resumed sessions repeat old calls
  const denied = new Set();
  let skipped = 0;

  for (const file of [roots].flat().flatMap(findLogs)) {
    if (fs.statSync(file).mtimeMs < since) continue;
    if (file.endsWith('.zst') && !zlib.createZstdDecompress) { skipped++; continue; }
    let projectDir, cwd, session = file;
    try {
      for await (const line of readline.createInterface({ input: open(file), crlfDelay: Infinity })) {
        if (!isRelevant(line) && (projectDir || !line.includes('"cwd"'))) continue;
        let entry;
        try { entry = JSON.parse(line); } catch { continue; } // a live session can end mid-line
        const event = read(entry);
        cwd = event.cwd ?? cwd;
        projectDir ??= cwd;
        session = event.session ?? session;
        for (const id of event.denied) denied.add(id);
        for (const { id, actions } of event.calls) {
          const time = Date.parse(entry.timestamp);
          if (seen.has(id) || !(time >= since)) continue;
          seen.set(id, { time, session, agent: event.agent, offences: actions.flatMap((a) => chargesForTool(a.tool, a.input, a.cwd ? path.resolve(cwd ?? '/', a.cwd) : cwd, projectDir).map(({ charge, evidence }) => ({
            charge, time, agent: event.agent, tool: a.tool, project: clean(path.basename(projectDir ?? '')), evidence: clean(evidence),
          }))) });
        }
      }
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

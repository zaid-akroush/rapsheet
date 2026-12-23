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

export async function scan(roots, { since = 0 } = {}) {
  const seen = new Map(); // tool call id -> offences; resumed sessions repeat old calls
  const denied = new Set();
  const sessions = new Set();
  const agents = new Set();
  let first = Infinity, last = 0, skipped = 0;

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
          first = Math.min(first, time);
          last = Math.max(last, time);
          sessions.add(session);
          agents.add(event.agent);
          seen.set(id, actions.flatMap((a) => chargesForTool(a.tool, a.input, a.cwd ? path.resolve(cwd ?? '/', a.cwd) : cwd, projectDir).map(({ charge, evidence }) => ({
            charge, time, agent: event.agent, tool: a.tool, project: clean(path.basename(projectDir ?? '')), evidence: clean(evidence),
          }))));
        }
      }
    } catch { skipped++; } // unreadable or damaged file: report it, keep going
  }

  const offences = [...seen].flatMap(([id, list]) => list.map((o) => ({ ...o, stopped: denied.has(id) })));
  offences.sort((a, b) => b.time - a.time);
  return { agents: [...agents].sort(), offences, calls: seen.size, sessions: sessions.size, first: seen.size ? first : null, last: seen.size ? last : null, skipped };
}

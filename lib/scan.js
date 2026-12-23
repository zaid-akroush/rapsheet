import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { chargesForTool } from './charges.js';

// How Claude Code itself opens a refusal. Anchored, so a command that ran and hit "Permission denied" still counts.
const DENIED = /^\s*(The user doesn't want to (proceed|take this action)|Permission (for|to) .{1,80}? (was|has been) denied|PreToolUse:\S+ hook)/;
const resultText = (content) => (typeof content === 'string' ? content : content?.[0]?.text ?? '');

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
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

export async function scan(root, { since = 0 } = {}) {
  const seen = new Map(); // tool call id -> offences; resumed sessions repeat old calls
  const denied = new Set();
  const sessions = new Set();
  let first = Infinity, last = 0;

  for (const file of findLogs(root)) {
    if (fs.statSync(file).mtimeMs < since) continue;
    let projectDir;
    for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
      const relevant = line.includes('"tool_use"') || line.includes('"tool_result"');
      if (!relevant && (projectDir || !line.includes('"cwd"'))) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; } // a live session can end mid-line
      projectDir ??= entry.cwd;
      const blocks = entry.message?.content;
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (block?.type === 'tool_result' && block.is_error && DENIED.test(resultText(block.content))) denied.add(block.tool_use_id);
        if (block?.type !== 'tool_use' || seen.has(block.id)) continue;
        const time = Date.parse(entry.timestamp);
        if (!(time >= since)) continue;
        first = Math.min(first, time);
        last = Math.max(last, time);
        sessions.add(entry.sessionId);
        seen.set(block.id, chargesForTool(block.name, block.input, entry.cwd, projectDir).map(({ charge, evidence }) => ({
          charge, time, tool: block.name, project: clean(path.basename(projectDir ?? '')), evidence: clean(evidence),
        })));
      }
    }
  }

  const offences = [...seen].flatMap(([id, list]) => list.map((o) => ({ ...o, stopped: denied.has(id) })));
  offences.sort((a, b) => b.time - a.time);
  return { offences, calls: seen.size, sessions: sessions.size, first: seen.size ? first : null, last: seen.size ? last : null };
}

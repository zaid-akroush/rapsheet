import fs from 'node:fs';
import path from 'node:path';

// Agents delete their old logs, so past calls are kept here. Evidence is already masked by clean().
// shortcut: one JSON file holding every call id, split it up if it grows past a few tens of MB.
export function load(file) {
  if (!fs.existsSync(file)) return new Map();
  const { version, calls } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (version !== 1 || !Array.isArray(calls)) throw new Error('unknown format');
  return new Map(calls);
}

export function save(file, calls) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const draft = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(draft, JSON.stringify({ version: 1, calls: [...calls] }), { mode: 0o600 });
  fs.renameSync(draft, file); // a crash mid-write must not damage the old record
}

#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { scan } from './lib/scan.js';
import { exposed, suggest } from './lib/fix.js';
import { load, save } from './lib/record.js';
import { html, skippedNote, summarise, terminal } from './lib/render.js';

const HELP = `rapsheet: your AI coding agent's criminal record

Usage: npx github:zaid-akroush/rapsheet [options]

  --days <n>    only look at the last n days
  --new         only show what is new since your last run
  --all         show every offence, not just the latest of each kind
  --html        write a report to ~/rapsheet.html
  --fix         print Claude Code rules that would have caught this (changes nothing)
  --json        print the findings as JSON
  --no-save     don't update the saved record in ~/.rapsheet
  --dir <path>  log folder (default: where each agent keeps its own)
  --version     show the version
  --help        show this text

Everything stays on this computer. Nothing is sent anywhere.`;

function fail(message) {
  console.error(`rapsheet: ${message}`);
  process.exit(1);
}

let options;
try {
  options = parseArgs({ options: {
    days: { type: 'string' }, all: { type: 'boolean' }, html: { type: 'boolean' }, fix: { type: 'boolean' }, new: { type: 'boolean' }, 'no-save': { type: 'boolean' },
    json: { type: 'boolean' }, dir: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  } }).values;
} catch (error) { fail(`${error.message}\nTry --help.`); }

if (options.help) {
  console.log(HELP);
  process.exit(0);
}
if (options.version) {
  console.log(JSON.parse(fs.readFileSync(new URL('package.json', import.meta.url), 'utf8')).version);
  process.exit(0);
}
if (process.platform === 'win32') fail('Windows is not supported yet, because its paths and commands would be misread. It works inside WSL.');
const days = Number(options.days ?? Infinity);
if (!(days > 0)) fail('--days needs a number above 0');
const home = os.homedir();
const claude = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
const codex = process.env.CODEX_HOME || path.join(home, '.codex');
const usual = [path.join(claude, 'projects'), path.join(codex, 'sessions'), path.join(codex, 'archived_sessions'),
  ...['tmp', 'antigravity/brain', 'antigravity-cli/brain'].map((d) => path.join(home, '.gemini', d))];
const dirs = (options.dir ? [options.dir] : usual).filter((d) => fs.existsSync(d));
if (!dirs.length) fail(`no logs found at ${options.dir ?? usual.join(', ')}. Use --dir if they are somewhere else.`);

// Logs passed with --dir may belong to someone else, so they stay out of the record.
const recordFile = options.dir ? null : path.join(home, '.rapsheet', 'record.json');
let saved, canSave = recordFile && !options['no-save'];
try { saved = recordFile ? load(recordFile) : new Map(); } catch (error) {
  console.error(`rapsheet: can't read ${recordFile} (${error.message}). Leaving it alone and using only the current logs.`);
  saved = new Map();
  canSave = false;
}

const { record, ...result } = await scan(dirs, { since: days === Infinity ? 0 : Date.now() - days * 86_400_000, saved, onlyNew: options.new });
if (canSave) {
  try { save(recordFile, record); } catch (error) { console.error(`rapsheet: can't save the record (${error.message}).`); }
}
if (options.fix) {
  const { settings, covered, total } = suggest(result.offences);
  console.log(JSON.stringify(settings, null, 2));
  console.error(`
These rules match ${covered} of ${total} Claude Code charges. To use them, merge them into
~/.claude/settings.json. "deny" blocks, "ask" makes Claude check with you first.
They match how the commands were written, so treat them as a seat belt, not a wall.`);
  const files = exposed(result.offences);
  if (files.length) console.error(`\nAn agent opened these secret files. Consider replacing the keys in them:\n${files.map((f) => `  ${f}`).join('\n')}`);
} else if (options.json) console.log(JSON.stringify({ verdict: summarise(result).verdict, ...result }, null, 2));
else if (!result.calls) {
  console.log(options.new ? 'Nothing new since your last run.' : 'No agent activity found.');
  if (result.skipped) console.log(skippedNote(result.skipped));
}
else console.log(terminal(result, { color: process.stdout.isTTY && !process.env.NO_COLOR, all: options.all }));
if (options.html) {
  const file = path.join(os.homedir(), 'rapsheet.html');
  fs.writeFileSync(file, html(result), { mode: 0o600 }); // the evidence part is private
  console.error(`Report saved to ${file}`);
}

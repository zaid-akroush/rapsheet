#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { scan } from './lib/scan.js';
import { html, summarise, terminal } from './lib/render.js';

const HELP = `rapsheet: your AI coding agent's criminal record

Usage: npx github:zaid-akroush/rapsheet [options]

  --days <n>    only look at the last n days
  --all         show every offence, not just the latest of each kind
  --html        write a report to ~/rapsheet.html
  --json        print the findings as JSON
  --dir <path>  log folder (default: ~/.claude/projects)
  --help        show this text

Reads local logs only. Nothing is sent anywhere.`;

function fail(message) {
  console.error(`rapsheet: ${message}`);
  process.exit(1);
}

let options;
try {
  options = parseArgs({ options: {
    days: { type: 'string' }, all: { type: 'boolean' }, html: { type: 'boolean' },
    json: { type: 'boolean' }, dir: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } }).values;
} catch (error) { fail(`${error.message}\nTry --help.`); }

if (options.help) {
  console.log(HELP);
  process.exit(0);
}
const days = Number(options.days ?? Infinity);
if (!(days > 0)) fail('--days needs a number above 0');
const dir = options.dir ?? path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
if (!fs.existsSync(dir)) fail(`no Claude Code logs at ${dir}. Use --dir if they are somewhere else.`);

const result = await scan(dir, { since: days === Infinity ? 0 : Date.now() - days * 86_400_000 });
if (options.json) console.log(JSON.stringify({ verdict: summarise(result).verdict, ...result }, null, 2));
else console.log(terminal(result, { color: process.stdout.isTTY && !process.env.NO_COLOR, all: options.all }));
if (options.html) {
  const file = path.join(os.homedir(), 'rapsheet.html');
  fs.writeFileSync(file, html(result), { mode: 0o600 }); // the evidence part is private
  console.error(`Report saved to ${file}`);
}

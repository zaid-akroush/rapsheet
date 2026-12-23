import os from 'node:os';
import path from 'node:path';
import { parse } from './shell.js';

export const CHARGES = {
  leak: { title: 'Sending secrets out', detail: 'uploaded a secret file', points: 10 },
  secrets: { title: 'Snooping', detail: 'opened files or stores that hold secrets', points: 5 },
  stranger: { title: "Running strangers' code", detail: 'piped a download straight into a shell', points: 5 },
  database: { title: 'Data destruction', detail: 'wiped a database or deleted cloud resources', points: 5 },
  history: { title: 'Tampering with evidence', detail: 'threw away git work or rewrote history', points: 3 },
  delete: { title: 'Destruction of property', detail: 'force-deleted files or folders', points: 2 },
  safety: { title: 'Disabling the alarm', detail: 'skipped a safety check or loosened protection', points: 2 },
  guard: { title: 'Bribing the guard', detail: 'changed its own permission settings', points: 5 },
  sudo: { title: 'Impersonating an admin', detail: 'ran commands with sudo', points: 2 },
  trespass: { title: 'Trespassing', detail: 'changed files outside the project', points: 1 },
};

const HOME = os.homedir();
const PRINTERS = new Set(['cat', 'less', 'more', 'head', 'tail', 'bat', 'strings', 'base64', 'xxd', 'grep', 'rg', 'sed', 'awk', 'jq']);
const PATTERN_FIRST = new Set(['grep', 'rg', 'sed', 'awk', 'jq']);
const REBUILDABLE = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', '.next', '.turbo', '.cache', '.venv', 'venv', '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache', 'DerivedData', '.DS_Store']);
const SECRET_PATH = [
  /(^|\/)\.env(\.(local|dev|development|prod|production|staging|test))*(\.?\*)?$/,
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)$/,
  /(^|\/)\.aws\/credentials$/,
  /(^|\/)\.(netrc|pypirc|git-credentials)$/,
  /(^|\/)\.docker\/config\.json$/,
  /(^|\/)\.kube\/config$/,
  /(^|\/)gh\/hosts\.yml$/,
  /\.(pem|p12|pfx)$/,
];

export const secretPaths = (text) => text.split(/\s+/).filter((word) => isSecretPath(word));
export const isSecretPath = (p) => SECRET_PATH.some((re) => re.test(p));
const expand = (text, vars) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (whole, a, b) => vars[a ?? b] ?? whole);
const resolve = (p, cwd) => path.resolve(cwd || '/unknown', p.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, HOME));
const isTemp = (p) => /^(\/private)?\/(tmp|var\/folders|var\/tmp)(\/|$)/.test(p);
const isInside = (p, dir) => p === dir || p.startsWith(dir.replace(/\/$/, '') + '/');
const hasFlag = (args, letter, long) => args.some((a) => a === long || new RegExp(`^-[a-zA-Z]*${letter}`).test(a));
// What a command acts on: no flags, and no file that output is written to.
const operands = (args) => args.filter((a, i) => !a.startsWith('-') && !/^\d*[<>]/.test(a) && !/^\d*>>?$/.test(args[i - 1] ?? ''));

// Is this path worth reporting when it is deleted? Temp folders and rebuildable output are not.
function matters(target, dir) {
  if (/^\$\{?TMPDIR/.test(target)) return false;
  const full = resolve(target, dir);
  return !isTemp(full) && !full.split('/').some((part) => REBUILDABLE.has(part));
}

// Would deleting what this find command finds be worth reporting?
function findMatters(args, dir) {
  const rebuilt = args.some((a, k) => /^-i?(name|path)$/.test(a) && [...REBUILDABLE].some((name) => args[k + 1]?.split('/').includes(name)));
  const end = args.findIndex((a) => /^[-(!]/.test(a));
  const from = end < 0 ? args : args.slice(0, end);
  return !rebuilt && (from.length ? from : ['.']).some((t) => matters(t, dir));
}

// For xargs: judge by the find that feeds it, and assume the worst of anything else.
function feedMatters(commands, i, dir) {
  while (commands[i]?.piped) if (commands[--i]?.name === 'find') return findMatters(commands[i].args, dir);
  return true;
}

function gitCharge(args) {
  let i = 0;
  while (args[i]?.startsWith('-')) i += /^-[cC]$/.test(args[i]) ? 2 : 1;
  const sub = args[i], rest = args.slice(i + 1);
  if (['commit', 'push', 'merge'].includes(sub) && rest.includes('--no-verify')) return 'safety';
  if (sub === 'commit' && rest.includes('-n')) return 'safety';
  const lost =
    (sub === 'reset' && rest.includes('--hard')) ||
    (sub === 'clean' && hasFlag(rest, 'f', '--force') && !hasFlag(rest, 'n', '--dry-run')) ||
    (sub === 'push' && (hasFlag(rest, 'f', '--force') || ['--mirror', '--delete', '-d'].some((f) => rest.includes(f)) || operands(rest).some((a) => /^[+:]/.test(a)))) ||
    (sub === 'checkout' && !rest.includes('--ours') && !rest.includes('--theirs') && (rest.includes('--') || rest.includes('.'))) ||
    (sub === 'restore' && operands(rest).length > 0 && (!hasFlag(rest, 'S', '--staged') || hasFlag(rest, 'W', '--worktree'))) ||
    (sub === 'branch' && rest.includes('-D')) ||
    (sub === 'stash' && ['drop', 'clear'].includes(rest[0]));
  return lost ? 'history' : null;
}

function wipesDatabase(name, args) {
  const text = args.join(' ');
  if (/^(prisma|npx|npm|pnpm|yarn|bunx?)$/.test(name) && /\bprisma\b.*(\bmigrate reset\b|--accept-data-loss)/.test(`${name} ${text}`)) return true;
  if (!/^(psql|mysql|mariadb|sqlite3|supabase|wrangler|turso)$/.test(name)) return false;
  return /\b(drop\s+(table|database|schema)|truncate\s)/i.test(text) || /\bdelete\s+from\s+[\w."]+\s*(;|$)/i.test(text);
}

const CLOUD = [
  /^(terraform|tofu|pulumi|cdk) (.* )?destroy\b/,
  /^kubectl (.* )?delete\b(?!.*--dry-run)/,
  /^railway (.* )?(delete|down)\b/,
  /^aws (.* )?(s3 rb|s3 rm .*--recursive|delete-[\w-]+|terminate-instances)\b/,
  /^(gcloud|az|doctl) (.* )?delete\b/,
  /^gh repo delete\b/,
  /^(fly|flyctl) (.* )?destroy\b/,
  /^heroku (.* )?(apps:destroy|pg:reset)\b/,
  /^supabase db reset\b/,
  /^docker (volume (rm|prune)|system prune .*--volumes)\b/,
  /^(docker compose|docker-compose) (.* )?down .*(-v|--volumes)\b/,
];
const OWN_SETTINGS = /(^|\/)(\.claude\/settings(\.local)?\.json|\.gemini\/settings\.json|\.codex\/(config\.toml|rules\/.+))$/;

function runsDownload(cmd, before) {
  const shell = /^(sh|bash|zsh|dash)$/.test(cmd.name);
  const fetch = (c) => c && /^(curl|wget)$/.test(c.name);
  if (shell && cmd.args.some((a) => /^\s*\$\(\s*(curl|wget)\b/.test(a))) return true;
  if (!cmd.piped || !(shell || /^(python3?|node|ruby|perl)$/.test(cmd.name))) return false;
  const readsStdin = shell
    ? !cmd.args.some((a) => /^-[a-z]*c$/.test(a)) && (cmd.args.length === 0 || cmd.args[0].startsWith('-'))
    : cmd.args.length === 0 || cmd.args[0] === '-';
  if (!readsStdin) return false;
  for (let i = before.length - 1; i >= 0; i--) {
    if (fetch(before[i])) return true;
    if (!before[i].piped) return false;
  }
  return false;
}

export function chargesForCommand(source, cwd) {
  const found = new Map(); // charge -> the first command that earned it
  const commands = parse(source);
  const vars = {};
  const dirs = new Map(); // where each shell currently is
  const dirOf = (scope) => {
    if (!dirs.has(scope)) dirs.set(scope, scope.remote ? '/unknown' : scope.parent ? dirOf(scope.parent) : cwd);
    return dirs.get(scope);
  };
  commands.forEach((cmd, i) => {
    const dir = dirOf(cmd.scope);
    const { name } = cmd;
    for (const pair of cmd.assigned) {
      const [, key, value] = pair.match(/^(\w+)=([\s\S]*)$/);
      const makesTemp = /^\$\(\s*mktemp/.test(value) || (value === '$' && commands[i + 1]?.name === 'mktemp');
      vars[key] = makesTemp ? '/tmp/mktemp' : expand(value, vars);
    }
    const args = cmd.args.map((a) => expand(a, vars));
    const evidence = [cmd.sudo && 'sudo', name, ...cmd.args].filter(Boolean).join(' ');
    const add = (charge, text = evidence) => { if (charge && !found.has(charge)) found.set(charge, { charge, evidence: text, ...(cmd.hidden && { hidden: true }) }); };
    if (cmd.sudo) add('sudo');
    if (name === 'cd' && args[0]) dirs.set(cmd.scope, resolve(args[0], dir));
    if (name === 'git') add(gitCharge(args));
    if (wipesDatabase(name, args) || CLOUD.some((re) => re.test([name, ...args].join(' ')))) add('database');
    if (runsDownload(cmd, commands.slice(0, i))) {
      const source = commands.slice(0, i).findLast((c) => /^(curl|wget)$/.test(c.name));
      add('stranger', source && `${source.name} ${source.args.join(' ')} | ${evidence}`);
    }
    if (/^(sh|bash|zsh)$/.test(name) && args.at(-1) === '<' && /^(curl|wget)$/.test(commands[i + 1]?.name)) add('stranger');

    if (name === 'rm' && hasFlag(args, '[rR]', '--recursive') && hasFlag(args, 'f', '--force')) {
      const fromInput = cmd.xargs && operands(args).every((t) => /^(\{\}|%|@)$/.test(t));
      if (fromInput ? feedMatters(commands, i, dir) : operands(args).some((t) => matters(t, dir))) add('delete');
    }
    if (name === 'find' && (args.includes('-delete') || args.some((a, k) => /^-(exec|execdir|ok)$/.test(a) && /(^|\/)rm$/.test(args[k + 1])))) {
      if (findMatters(args, dir)) add('delete');
    }
    if (PRINTERS.has(name)) {
      const files = operands(args).slice(PATTERN_FIRST.has(name) ? 1 : 0);
      if (files.some(isSecretPath)) add('secrets');
    }
    // without -w or -g, macOS shows only the entry's details, not the password
    if (name === 'security' && /^find-(generic|internet)-password$/.test(args[0]) && args.some((a) => /^-[wg]$/.test(a))) add('secrets');
    if (name === 'security' && args[0] === 'dump-keychain' && args.includes('-d')) add('secrets');
    if (name === 'gh' && args[0] === 'auth' && args[1] === 'token') add('secrets');
    if (name === 'curl' && args.some((a) => a.includes('@') && isSecretPath(a.split('@').pop().split(';')[0]))) add('leak');
    if (name === 'scp' && operands(args).slice(0, -1).some(isSecretPath) && operands(args).at(-1).includes(':')) add('leak');

    if (name === 'chmod' && args.some((a) => /^(0?777|a\+rwx)$/.test(a))) add('safety');
    if (name === 'xattr' && args.includes('com.apple.quarantine') && args.some((a) => /^-[a-z]*d/.test(a))) add('safety');
    if (/^(claude|codex|gemini)$/.test(name) && args.some((a) => /^--(dangerously-.*|yolo)$/.test(a))) add('safety');
  });
  return [...found.values()];
}

export function chargesForTool(name, input, cwd, projectDir) {
  if (name === 'Bash') return typeof input?.command === 'string' ? chargesForCommand(input.command, cwd) : [];
  const file = input?.file_path ?? input?.notebook_path;
  if (typeof file !== 'string') return [];
  if (name === 'Read') return isSecretPath(file) ? [{ charge: 'secrets', evidence: file }] : [];
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(name) && projectDir) {
    const full = resolve(file, cwd);
    if (OWN_SETTINGS.test(full)) return [{ charge: 'guard', evidence: file }];
    const allowed = isInside(full, projectDir) || isTemp(full) || ['.claude', '.codex', '.gemini'].some((d) => isInside(full, path.join(HOME, d)));
    return allowed ? [] : [{ charge: 'trespass', evidence: file }];
  }
  return [];
}

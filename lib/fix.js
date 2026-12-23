import { secretPaths } from './charges.js';

// Suggests Claude Code permission rules that match what the agent actually ran.
// Rule syntax: https://code.claude.com/docs/en/permissions
// Secret files are denied. Commands only ask first, because most have honest uses.
const CLOUD = /^(terraform|tofu|pulumi|cdk|kubectl|railway|gcloud|az|doctl|fly|flyctl|gh|heroku|supabase|aws|docker)\b.*?\b(destroy|delete|down|reset|rm|rb|prune|terminate-instances)\b/;

const RULES = [
  ['secrets', /(?:^|[\s/])(\.env(?:\.\w+)*)(?=\s|$)/g, 'deny', (m) => `Read(//**/${m[1]})`],
  ['secrets', /(?:^|[\s/])id_(?:rsa|ed25519|ecdsa|dsa)(?=\s|$)/g, 'deny', () => 'Read(~/.ssh/**)'],
  ['secrets', /\.aws\/credentials(?=\s|$)/g, 'deny', () => 'Read(~/.aws/**)'],
  ['secrets', /^security (find-\w+-password|dump-keychain)/g, 'ask', (m) => `Bash(security ${m[1]} *)`],
  ['secrets', /^gh auth token/g, 'ask', () => 'Bash(gh auth token *)'],
  ['leak', /^(curl|scp)\b/g, 'ask', (m) => `Bash(${m[1]} *.env*)`],
  ['stranger', /\| (?:sudo )?(sh|bash|zsh)$/g, 'ask', (m) => `Bash(${m[1]})`],
  ['stranger', /\| (?:sudo )?(sh|bash|zsh) -s\b/g, 'ask', (m) => `Bash(${m[1]} -s *)`],
  ['database', CLOUD, 'ask', (m) => `Bash(${m[1]} *${m[2]}*)`],
  ['database', /^(?:(npx|npm|pnpm|yarn|bunx?) .*?)?prisma migrate reset/g, 'ask', (m) => `Bash(${m[1] ? `${m[1]} *` : ''}prisma migrate reset*)`],
  ['history', /^git push .*--force/g, 'ask', () => 'Bash(git push *--force*)'],
  ['history', /^git push -f\b/g, 'ask', () => 'Bash(git push -f*)'],
  ['history', /^git push .+ -f\b/g, 'ask', () => 'Bash(git push * -f*)'],
  ['history', /^git (reset|clean)\b/g, 'ask', (m) => `Bash(git ${m[1]} *)`],
  ['history', /^git (checkout|restore)\b/g, 'ask', (m) => `Bash(git ${m[1]} *)`],
  ['history', /^git branch .*-D\b/g, 'ask', () => 'Bash(git branch *-D*)'],
  ['history', /^git stash (drop|clear)/g, 'ask', (m) => `Bash(git stash ${m[1]} *)`],
  ['delete', /^find\b.*(-delete|-exec)/g, 'ask', (m) => `Bash(find *${m[1]}*)`],
  ['history', /^git push .*(--delete|--mirror)/g, 'ask', (m) => `Bash(git push *${m[1]}*)`],
  ['delete', /^rm (-\w+(?: -\w+)*) /g, 'ask', (m) => `Bash(rm ${m[1]} *)`],
  ['safety', /^git (commit|push|merge) .*--no-verify/g, 'ask', (m) => `Bash(git ${m[1]} *--no-verify*)`],
  ['safety', /^chmod\b/g, 'ask', () => 'Bash(chmod *)'],
  ['safety', /^xattr\b/g, 'ask', () => 'Bash(xattr *)'],
  ['sudo', /^sudo\b/g, 'ask', () => 'Bash(sudo *)'],
  ['guard', /^/g, 'ask', () => 'Edit(//**/.claude/settings*.json)'],
];

// Files whose contents an agent may have seen, so the keys in them may be worth replacing.
export function exposed(offences) {
  const files = offences.filter((o) => !o.stopped && ['secrets', 'leak'].includes(o.charge))
    .flatMap((o) => secretPaths(o.evidence.replace(/\S*@/g, ' ')).map((file) => `${o.project}: ${file}`));
  return [...new Set(files)].sort();
}

export function suggest(offences) {
  const rules = { deny: new Set(), ask: new Set() };
  let covered = 0;
  const open = offences.filter((o) => !o.stopped && o.agent === 'Claude Code');
  for (const { charge, evidence, hidden } of open) {
    if (hidden) continue; // rules don't see inside scripts or match full paths
    let matched = false;
    for (const [forCharge, pattern, list, write] of RULES) {
      if (forCharge !== charge) continue;
      const matches = pattern.global ? [...evidence.matchAll(pattern)] : [evidence.match(pattern)].filter(Boolean);
      for (const m of matches) { rules[list].add(write(m)); matched = true; }
    }
    if (matched) covered++;
  }
  return { settings: { permissions: { deny: [...rules.deny].sort(), ask: [...rules.ask].sort() } }, covered, total: open.length };
}

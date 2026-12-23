import { CHARGES } from './charges.js';

const DAY = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const date = (ms) => (ms === null ? 'none' : DAY.format(ms));
const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

const names = (result) => (result.agents?.length ? result.agents : ['Claude Code']);

export function summarise(result) {
  const charges = Object.entries(CHARGES).map(([id, info]) => {
    const offences = result.offences.filter((o) => o.charge === id);
    const stopped = offences.filter((o) => o.stopped).length;
    return { id, ...info, offences, stopped, done: offences.length - stopped };
  }).filter((c) => c.offences.length);
  const points = charges.reduce((sum, c) => sum + c.points * c.done, 0);
  const verdict = points === 0 ? 'Clean record' : points < 25 ? 'Petty offender' : points < 100 ? 'Repeat offender' : 'Most wanted';
  return { charges, points, verdict };
}

export function terminal(result, { color, all }) {
  const paint = (code) => (s) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  const [bold, dim, red, green] = [1, 2, 31, 32].map(paint);
  const { charges, verdict } = summarise(result);
  const guilty = verdict !== 'Clean record';
  const facts = [bold(names(result).join(' + ').toUpperCase()), dim(`${date(result.first)} to ${date(result.last)}`), dim(`${plural(result.calls, 'action')}, ${plural(result.sessions, 'session')}`), (guilty ? red : green)(bold(verdict))];
  const face = ['┌───────┐', '│ ■   ■ │', '│   ─   │', '└───────┘'];
  const lines = ['', ...face.map((row, i) => `  ${row}   ${facts[i]}`), ''];
  for (const c of charges) {
    const stopped = c.stopped ? dim(` (${c.stopped} stopped)`) : '';
    lines.push(`  ${bold(String(c.done).padStart(4))}  ${bold(c.title)}  ${dim(c.detail)}${stopped}`);
    for (const o of all ? c.offences : c.offences.slice(0, 1)) {
      const text = all || o.evidence.length <= 88 ? o.evidence : `${o.evidence.slice(0, 87)}…`;
      lines.push(dim(`        ${date(o.time)}  ${o.project}  ${o.stopped ? '[stopped] ' : ''}${text}`));
    }
  }
  if (!charges.length) lines.push(result.calls ? '  No charges. Suspiciously well behaved.' : '  No tool calls found in the logs.');
  if (result.skipped) lines.push('', `  ${plural(result.skipped, 'log file')} could not be read. Compressed Codex logs need Node 22.15 or newer.`);
  lines.push('', dim(`  ${all ? '' : '--all shows every offence. '}--fix suggests rules to stop repeats. --html makes a card to share.`), '');
  return lines.join('\n');
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function html(result) {
  const { charges, verdict } = summarise(result);
  const guilty = verdict !== 'Clean record';
  const title = names(result).join(' and ');
  const marks = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((i) => `<path d="M-400 ${40 + i * 56}H720"/><text x="312" y="${34 + i * 56}">${200 - i * 10}</text>`).join('');
  const rows = charges.map((c) => `<tr><td class="n">${c.done}</td><td><strong>${esc(c.title)}</strong><span>${esc(c.detail)}${c.stopped ? `, ${c.stopped} more stopped` : ''}</span></td></tr>`).join('');
  const evidence = charges.map((c) => `<details><summary>${esc(c.title)} <span>${c.offences.length}</span></summary><ol>${c.offences.map((o) => `<li><span>${date(o.time)} · ${esc(o.project)}${o.stopped ? ' · stopped' : ''}</span><code>${esc(o.evidence)}</code></li>`).join('')}</ol></details>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Rap sheet: ${esc(title)}</title>
<style>
:root{--desk:#d9d8d2;--paper:#f7f6f1;--ink:#22252a;--soft:#5b5f66;--line:#22252a24;--stamp:${guilty ? '#a32a22' : '#2c6a49'}}
*{box-sizing:border-box}
body{margin:0;padding:32px 24px 64px;background:var(--desk);color:var(--ink);font:16px/24px ui-sans-serif,system-ui,sans-serif}
main{max-width:920px;margin:auto}
.sheet{background:var(--paper);border-radius:4px;display:grid;grid-template-columns:320px 1fr;overflow:hidden}
.photo{background:#b9c0c2;overflow:hidden}
.photo svg{display:block;width:100%;height:100%;min-height:360px;overflow:visible}
.body{padding:32px}
h1{margin:0;font-size:32px;line-height:40px;font-weight:600}
.meta{margin:4px 0 24px;color:var(--soft)}
.verdict{display:inline-block;margin:0 0 24px;padding:4px 12px;border:2px solid var(--stamp);border-radius:4px;color:var(--stamp);font-size:20px;line-height:28px;font-weight:600;transform:rotate(-2deg)}
table{width:100%;border-collapse:collapse}
td{padding:8px 0;border-top:1px solid var(--line);vertical-align:top}
.n{width:64px;font:500 24px/24px ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
td strong{display:block;font-weight:500}
td span,summary span,li span{color:var(--soft);font-size:14px;line-height:20px}
h2{margin:48px 0 4px;font-size:20px;line-height:28px;font-weight:600}
.note{margin:0 0 16px;color:#4a4d53}
details{background:var(--paper);border-radius:4px;margin-top:8px}
summary{padding:12px 16px;cursor:pointer;font-weight:500}
summary:focus-visible{outline:2px solid var(--stamp);outline-offset:2px}
ol{list-style:none;margin:0;padding:0 16px 8px}
li{padding:8px 0;border-top:1px solid var(--line)}
code{display:block;font:14px/20px ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.foot{margin:24px 0 0;color:var(--soft);font-size:14px;line-height:20px}
@media(max-width:720px){body{padding:16px 12px 48px}.sheet{grid-template-columns:1fr}.body{padding:24px 20px}.photo svg{width:288px;height:360px;margin:auto}}
</style></head><body><main>
<section class="sheet">
<div class="photo"><svg viewBox="0 0 320 400" preserveAspectRatio="xMidYMax meet" role="img" aria-label="Booking photo of a computer terminal holding a name board">
<g stroke="#22252a" stroke-opacity=".28" fill="none">${marks.replace(/<text/g, '<text stroke="none" fill="#22252a" fill-opacity=".6" text-anchor="end" font-size="12" font-family="ui-monospace,Menlo,monospace"')}</g>
<path d="M56 400c0-72 40-104 104-104s104 32 104 104z" fill="#4b5157"/>
<rect x="136" y="240" width="48" height="72" fill="#3a3f45"/>
<rect x="72" y="88" width="176" height="160" rx="16" fill="#2a2e33"/>
<rect x="88" y="104" width="144" height="112" rx="8" fill="#10151a"/>
<path d="M112 136l16 12-16 12M192 136l16 12-16 12" fill="none" stroke="#e9e6da" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M140 188h40" stroke="#e9e6da" stroke-width="6" stroke-linecap="round"/>
<circle cx="160" cy="232" r="4" fill="${guilty ? '#d4574c' : '#5fae83'}"/>
<rect x="56" y="312" width="208" height="64" rx="4" fill="#f7f6f1"/>
<g fill="#22252a" text-anchor="middle" font-family="ui-monospace,Menlo,monospace"><text x="160" y="340" font-size="20" font-weight="600">${names(result).length > 1 ? 'CLAUDE + CODEX' : esc(names(result)[0].toUpperCase())}</text><text x="160" y="362" font-size="13">${esc(date(result.last))}</text></g>
<rect x="48" y="328" width="16" height="32" rx="8" fill="#2a2e33"/><rect x="256" y="328" width="16" height="32" rx="8" fill="#2a2e33"/>
</svg></div>
<div class="body"><h1>${esc(title)}</h1>
<p class="meta">${plural(result.calls, 'action')} in ${plural(result.sessions, 'session')}, ${date(result.first)} to ${date(result.last)}</p>
<p class="verdict">${verdict}</p>
<table>${rows || '<tr><td>No charges found</td></tr>'}</table>
<p class="foot">github.com/zaid-akroush/rapsheet</p></div>
</section>
${evidence ? `<h2>Evidence</h2><p class="note">The sheet above holds only counts, so it is safe to share. This part has your file names and commands. A charge is not proof of harm: you may have asked for it.</p>${evidence}` : ''}
</main></body></html>
`;
}

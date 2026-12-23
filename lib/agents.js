// Turns one log line from any supported agent into the same few events:
//   { cwd, session }            where the agent is working
//   { calls: [{ id, actions }] }  what it tried, as Claude-style tool names and inputs
//   { denied: [id] }            calls that were refused and never ran

// How Claude Code itself opens a refusal. Anchored, so a command that ran and hit "Permission denied" still counts.
const CLAUDE_DENIED = /^\s*(The user doesn't want to (proceed|take this action)|Permission (for|to) .{1,80}? (was|has been) denied|PreToolUse:\S+ hook)/;
const CODEX_DENIED = /^\s*(exec_command failed|(exec command |patch )?rejected\b|automatic approval review denied)/i;

export const isRelevant = (line) => /"(tool_use|tool_result|session_meta|turn_context|(function|custom_tool|local_shell)_call(_output)?)"/.test(line);
const text = (content) => (typeof content === 'string' ? content : content?.[0]?.text ?? '');

function claude(entry) {
  const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
  return {
    agent: 'Claude Code', cwd: entry.cwd, session: entry.sessionId,
    calls: blocks.filter((b) => b?.type === 'tool_use').map((b) => ({ id: b.id, actions: [{ tool: b.name, input: b.input }] })),
    denied: blocks.filter((b) => b?.type === 'tool_result' && b.is_error && CLAUDE_DENIED.test(text(b.content))).map((b) => b.tool_use_id),
  };
}

const quote = (arg) => `'${String(arg).replaceAll("'", "'\\''")}'`;
const bash = (command, cwd) => ({ tool: 'Bash', input: { command: Array.isArray(command) ? command.map(quote).join(' ') : command }, cwd: cwd || undefined });
const patch = (source) => [...source.matchAll(/^.*?\*\*\* (?:Add|Update|Delete) File: (.+?)(?=\\n|$)|\\n\*\*\* (?:Add|Update|Delete) File: (.+?)(?=\\n|$)/gm)]
  .map((m) => ({ tool: 'Write', input: { file_path: (m[1] ?? m[2]).trim() } }));
const unquote = (literal) => literal.slice(1, -1).replace(/\\([\s\S])/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c);

function codexActions(p) {
  if (p.type === 'local_shell_call') return [bash(p.action?.command, p.action?.working_directory)];
  if (p.type === 'function_call') {
    let args;
    try { args = JSON.parse(p.arguments); } catch { return []; }
    if (['exec_command', 'shell', 'shell_command', 'container.exec'].includes(p.name)) return [bash(args?.cmd ?? args?.command, args?.workdir)];
    return p.name === 'apply_patch' ? patch(String(args?.input ?? '')) : [];
  }
  const source = String(p.input ?? '');
  if (p.name === 'apply_patch') return patch(source);
  // shortcut: in Codex's JavaScript mode only commands written as plain strings are seen, upgrade if users report misses.
  const commands = [...source.matchAll(/\bcmd["']?\s*:\s*("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`)/g)];
  return [...commands.map((m) => bash(unquote(m[1]))), ...patch(source)];
}

function codex({ type, payload: p }) {
  const event = { agent: 'Codex', calls: [], denied: [] };
  if (type === 'session_meta') Object.assign(event, { cwd: p.cwd, session: p.id });
  else if (type === 'turn_context') event.cwd = p.cwd;
  else if (/_call$/.test(p.type)) event.calls.push({ id: p.call_id ?? p.id, actions: codexActions(p) });
  else if (/_call_output$/.test(p.type) && CODEX_DENIED.test(text(p.output))) event.denied.push(p.call_id);
  return event;
}

export function read(entry) {
  if (entry?.payload && typeof entry.payload === 'object') return codex(entry);
  return claude(entry ?? {});
}

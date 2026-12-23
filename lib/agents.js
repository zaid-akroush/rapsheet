// Turns one log line from any supported agent into the same few events:
//   { cwd, session }            where the agent is working
//   { calls: [{ id, actions }] }  what it tried, as Claude-style tool names and inputs
//   { denied: [id] }            calls that were refused and never ran
//   { time }                    when, if not in the entry's own timestamp field

// How Claude Code itself opens a refusal. Anchored, so a command that ran and hit "Permission denied" still counts.
const CLAUDE_DENIED = /^\s*(The user doesn't want to (proceed|take this action)|Permission (for|to) .{1,80}? (was|has been) denied|PreToolUse:\S+ hook)/;
const CODEX_DENIED = /^\s*(exec_command failed|(exec command |patch )?rejected\b|automatic approval review denied)/i;

export const isRelevant = (line) => /"(tool_use|tool_result|tool_calls|toolCalls|session_meta|turn_context|(function|custom_tool|local_shell)_call(_output)?)"/.test(line);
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

// shortcut: in Codex's JavaScript mode only commands written as plain strings are seen, upgrade if users report misses.
function fromJavaScript(source) {
  const commands = [...source.matchAll(/\bcmd["']?\s*:\s*("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`)/g)];
  return [...commands.map((m) => bash(unquote(m[1]))), ...patch(source)];
}

function codexActions(p) {
  const name = String(p.name ?? '').replace(/^functions\./, '');
  if (p.type === 'local_shell_call') return [bash(p.action?.command, p.action?.working_directory)];
  if (p.type === 'function_call') {
    let args;
    try { args = JSON.parse(p.arguments); } catch { return []; }
    if (['exec_command', 'shell', 'shell_command', 'container.exec'].includes(name)) return [bash(args?.cmd ?? args?.command, args?.workdir)];
    if (name === 'exec') return fromJavaScript(String(args?.code ?? ''));
    return name === 'apply_patch' ? patch(String(args?.input ?? '')) : [];
  }
  const source = String(p.input ?? '');
  return name === 'apply_patch' ? patch(source) : fromJavaScript(source);
}

function codex({ type, payload: p }) {
  const event = { agent: 'Codex', calls: [], denied: [] };
  if (type === 'session_meta') Object.assign(event, { cwd: p.cwd, session: p.id });
  else if (type === 'turn_context') event.cwd = p.cwd;
  else if (/_call$/.test(p.type)) event.calls.push({ id: p.call_id ?? p.id, actions: codexActions(p) });
  else if (/_call_output$/.test(p.type) && CODEX_DENIED.test(text(p.output))) event.denied.push(p.call_id);
  return event;
}

// Gemini CLI: packages/core/src/services/chatRecordingTypes.ts
const GEMINI_TOOLS = { run_shell_command: 'Bash', read_file: 'Read', write_file: 'Write', replace: 'Edit' };
function gemini(entry) {
  const calls = Array.isArray(entry.toolCalls) ? entry.toolCalls.filter(Boolean) : []; // one broken entry must not hide the rest
  return {
    agent: 'Gemini CLI',
    calls: calls.map((c) => ({ id: c.id, actions: [{ tool: GEMINI_TOOLS[c.name], input: c.args, cwd: c.args?.dir_path }] })),
    denied: calls.filter((c) => c.status === 'cancelled').map((c) => c.id),
  };
}

// Antigravity gives calls no id and does not link refusals to them, so a refused command still counts.
const ANTIGRAVITY_TOOLS = { run_command: 'Bash', read_file: 'Read', view_file: 'Read', write_file: 'Write', write_to_file: 'Write', edit_file: 'Edit', replace_file_content: 'Edit' };
function antigravity(entry) {
  return {
    agent: 'Antigravity', time: entry.created_at, denied: [],
    calls: entry.tool_calls.map((call) => call ?? {}).map(({ name, args }, i) => ({
      step: `${entry.step_index}.${i}`,
      actions: [{ tool: ANTIGRAVITY_TOOLS[name], cwd: args?.Cwd, input: { command: args?.CommandLine, file_path: args?.Path ?? args?.AbsolutePath ?? args?.TargetFile } }],
    })),
  };
}

export function read(entry) {
  if (entry?.payload && typeof entry.payload === 'object') return codex(entry);
  if (Array.isArray(entry?.tool_calls) && 'step_index' in entry) return antigravity(entry);
  if (entry?.type === 'gemini') return gemini(entry);
  return claude(entry ?? {});
}

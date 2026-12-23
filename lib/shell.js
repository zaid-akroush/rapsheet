// Splits a shell command line into simple commands, so that text which only
// mentions "rm -rf" (a commit message, a grep pattern) is not mistaken for running it.

const HEREDOC = /(?<!<)<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n((?:[\s\S]*?\n)??)[ \t]*\2(?=\n|$)/g;
const FED_TO_SHELL = /(^|[\s;&|(/])(ba|z|da)?sh(\s+-\w+)*\s*$/;
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'time', 'nohup', 'command', 'builtin', 'exec', 'env', 'caffeinate', 'stdbuf', 'nice', 'timeout', 'gtimeout', 'xargs']);
const FLAGS_WITH_VALUE = {
  xargs: /^-[nIPLsE]$/, nice: /^-n$/, timeout: /^-[ks]$/, gtimeout: /^-[ks]$/, stdbuf: /^-[ioe]$/, env: /^-[uCS]$/, caffeinate: /^-[tw]$/,
};
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);

// Reads up to the bracket that closes a $( and returns the text inside.
function substitution(text, start) {
  let depth = 1, i = start;
  for (; i < text.length && depth; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
  return text.slice(start, depth ? i : i - 1);
}

const MAX_NESTING = 10; // deeper than anyone writes, shallow enough that a hostile log can't exhaust the stack

// A scope is one shell: a cd inside ( ), $( ) or a script does not move the shell around it.
function split(source, scope, nesting = 0) {
  const text = source.replace(HEREDOC, (_, _quote, _tag, rest, body, at, whole) => {
    const before = whole.slice(whole.lastIndexOf('\n', at) + 1, at);
    return FED_TO_SHELL.test(before) ? `${rest}\n${body}` : rest;
  }).replace(/\\\n/g, ' ');
  const segments = [];
  let words = [], word = null, quote = null, piped = false;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endSegment = (nextPiped) => {
    endWord();
    if (words.length) segments.push({ words, piped, scope });
    words = [];
    piped = nextPiped;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && /["\\$`]/.test(text[i + 1] ?? '')) word += text[++i];
      else {
        const inner = quote !== '"' || nesting >= MAX_NESTING ? '' : c === '`' ? text.slice(i + 1, Math.max(i + 1, text.indexOf('`', i + 1))) : c === '$' && text[i + 1] === '(' ? substitution(text, i + 2) : '';
        if (inner) {
          segments.push(...split(inner, { parent: scope }, nesting + 1)); // it runs before the command around it
          const length = inner.length + (c === '`' ? 1 : 2);
          word += text.slice(i, i + length + 1);
          i += length;
        } else word += c;
      }
    } else if (c === '"' || c === "'") { quote = c; word ??= ''; }
    else if (c === '\\') word = (word ?? '') + (text[++i] ?? '');
    else if (c === '#' && word === null) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; }
    else if (c === '&' && (text[i - 1] === '>' || text[i + 1] === '>')) word = (word ?? '') + c;
    else if (c === '|') {
      const or = text[i + 1] === '|';
      if (or || text[i + 1] === '&') i++;
      endSegment(!or);
    } else if (';&\n()`'.includes(c)) {
      endSegment(false);
      if (c === '(') scope = { parent: scope };
      if (c === ')') scope = scope.parent ?? scope;
    }
    else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endSegment(false);
  return segments;
}

function unwrap(words) {
  const argv = [...words];
  const assigned = [];
  let sudo = false, xargs = false;
  while (argv.length) {
    if (/^\w+=/.test(argv[0]) || KEYWORDS.has(argv[0])) {
      const wrapper = argv.shift();
      if (wrapper.includes('=')) assigned.push(wrapper);
      const valued = FLAGS_WITH_VALUE[wrapper];
      while (valued && argv[0]?.startsWith('-')) {
        const flag = argv.shift();
        if (valued.test(flag)) argv.shift();
      }
      if (/timeout$/.test(wrapper)) argv.shift(); // the time limit
      if (wrapper === 'xargs') xargs = true;
    } else if (argv[0] === 'sudo') {
      sudo = true;
      argv.shift();
      while (argv[0]?.startsWith('-')) if (/^-[ugpC]$/.test(argv.shift())) argv.shift();
    } else break;
  }
  return { argv, sudo, xargs, assigned };
}

// Commands that run another command given to them as text.
function innerScript(name, args) {
  if (SHELLS.has(name)) {
    const c = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    return c >= 0 ? args[c + 1] : '';
  }
  if (name === 'eval') return args.join(' ');
  if (name === 'ssh') {
    let i = 0;
    while (args[i]?.startsWith('-')) i += /^-[bcDEeFIiJLlmOopQRSWw]$/.test(args[i]) ? 2 : 1;
    return args.slice(i + 1).join(' ');
  }
  return '';
}

// `hidden` commands are written in a way Claude Code's permission rules don't match.
export function parse(source, scope = {}, depth = 0) {
  return split(source, scope).flatMap(({ words, piped, scope }) => {
    const { argv, sudo, xargs, assigned } = unwrap(words);
    const name = argv[0]?.split('/').pop() ?? '';
    const command = { name, args: argv.slice(1), piped, sudo, xargs, assigned, scope, hidden: depth > 0 || Boolean(argv[0]?.includes('/')) };
    const script = depth < 4 ? innerScript(name, command.args) : '';
    return [command, ...(script ? parse(script, { parent: scope, remote: name === 'ssh' }, depth + 1) : [])];
  });
}

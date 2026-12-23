// Splits a shell command line into simple commands, so that text which only
// mentions "rm -rf" (a commit message, a grep pattern) is not mistaken for running it.
// shortcut: $(...) inside double quotes and heredocs fed to a shell are not parsed, upgrade if misses are reported.

const HEREDOC = /(?<!<)<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\n|$)/g;
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'time', 'nohup', 'command', 'exec', 'env', 'xargs']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);

function split(source) {
  const text = source.replace(HEREDOC, '$3').replace(/\\\n/g, ' ');
  const segments = [];
  let words = [], word = null, quote = null, piped = false;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endSegment = (nextPiped) => {
    endWord();
    if (words.length) segments.push({ words, piped });
    words = [];
    piped = nextPiped;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && /["\\$`]/.test(text[i + 1] ?? '')) word += text[++i];
      else word += c;
    } else if (c === '"' || c === "'") { quote = c; word ??= ''; }
    else if (c === '\\') word = (word ?? '') + (text[++i] ?? '');
    else if (c === '#' && word === null) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; }
    else if (c === '&' && (text[i - 1] === '>' || text[i + 1] === '>')) word = (word ?? '') + c;
    else if (c === '|') {
      const or = text[i + 1] === '|';
      if (or || text[i + 1] === '&') i++;
      endSegment(!or);
    } else if (';&\n()`'.includes(c)) endSegment(false);
    else if (/\s/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  endSegment(false);
  return segments;
}

function unwrap(words) {
  const argv = [...words];
  const assigned = [];
  let sudo = false;
  while (argv.length) {
    if (/^\w+=/.test(argv[0]) || KEYWORDS.has(argv[0])) {
      const wrapper = argv.shift();
      if (wrapper.includes('=')) assigned.push(wrapper);
      if (wrapper === 'xargs') while (argv[0]?.startsWith('-')) argv.shift();
    } else if (argv[0] === 'sudo') {
      sudo = true;
      argv.shift();
      while (argv[0]?.startsWith('-')) if (/^-[ugpC]$/.test(argv.shift())) argv.shift();
    } else break;
  }
  return { argv, sudo, assigned };
}

export function parse(source, depth = 0) {
  return split(source).flatMap(({ words, piped }) => {
    const { argv, sudo, assigned } = unwrap(words);
    const name = argv[0]?.split('/').pop() ?? '';
    const command = { name, args: argv.slice(1), piped, sudo, assigned };
    const c = SHELLS.has(name) ? command.args.findIndex((a) => /^-[a-z]*c$/.test(a)) : -1;
    const inner = c >= 0 && depth < 3 ? parse(command.args[c + 1] ?? '', depth + 1) : [];
    return [command, ...inner];
  });
}

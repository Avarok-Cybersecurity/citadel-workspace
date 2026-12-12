/**
 * The text in a Rust (or Swift) file that a person could read: its string literals that read as
 * prose, outside comments, tests, log lines and panics. Pure.
 *
 * A request handler's error string travels to the page and is shown there, and nothing in the
 * source says which ones do, so every prose string counts unless it is an argument of a call that
 * only a log or a crash report sees.
 */
import { isProse } from './level-words.mjs';

const QUIET = /(?:^|[^\w])(?:(?:\w+::)*(?:info|warn|error|debug|trace|log|println|eprintln|print|panic|unreachable|todo|assert|assert_eq|assert_ne|debug_assert|debug_assert_eq|cfg|doc|span|instrument|event)!|#!?\[[^\]]*|NSLog|print)\s*\($|\.expect(?:_err)?\s*\($/;

/** Where the bracket opened at `open` closes, skipping strings and comments via `tokens`. */
function blockEnd(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') { depth -= 1; if (depth === 0) return i + 1; }
  }
  return code.length;
}

/** Split `source` into strings and code, the code with comments and strings blanked (same length). */
function lex(source) {
  const code = [...source];
  const strings = [];
  const blank = (from, to) => { for (let i = from; i < to; i += 1) if (code[i] !== '\n') code[i] = ' '; };
  for (let i = 0; i < source.length;) {
    if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i);
      blank(i, end < 0 ? source.length : end);
      i = end < 0 ? source.length : end;
    } else if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      blank(i, end < 0 ? source.length : end + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (/^b?r#*"/.test(source.slice(i, i + 12)) && !/\w/.test(source[i - 1] ?? '')) {
      const hashes = /^b?r(#*)"/.exec(source.slice(i, i + 12));
      const start = i + hashes[0].length;
      const end = source.indexOf(`"${hashes[1]}`, start);
      strings.push({ at: i, text: source.slice(start, end) });
      blank(i, end + 1 + hashes[1].length);
      i = end + 1 + hashes[1].length;
    } else if (source[i] === "'" && /^'(\\.[^']*|[^\\'])'/u.test(source.slice(i, i + 12))) {
      const length = /^'(\\.[^']*|[^\\'])'/u.exec(source.slice(i, i + 12))[0].length;
      blank(i, i + length);
      i += length;
    } else if (source[i] === '"') {
      let end = i + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      // A trailing backslash joins the lines of one literal; `{x}` is where a value goes.
      const text = source.slice(i + 1, end).replace(/\\\r?\n\s*/g, '').replace(/\\[nt"]/g, ' ');
      strings.push({ at: i, text });
      blank(i, end + 1);
      i = end + 1;
    } else i += 1;
  }
  return { code: code.join(''), strings };
}

/** The spans that are tests: `#[cfg(test)] mod x { … }` and `#[test] fn x() { … }`. */
function testSpans(code) {
  const spans = [];
  for (const m of code.matchAll(/#\[(?:cfg\((?:all\()?test\b[^\]]*|(?:\w+::)*test(?:\([^\]]*)?)\][^;{]*\{/g)) {
    spans.push([m.index, blockEnd(code, m.index + m[0].length - 1)]);
  }
  return spans;
}

/** The names of the calls a position is inside of, innermost first, up to the statement's start. */
function insideQuietCall(code, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i -= 1) {
    const c = code[i];
    if (c === ')') depth += 1;
    else if (c === '(') {
      if (depth > 0) { depth -= 1; continue; }
      if (QUIET.test(code.slice(Math.max(0, i - 60), i + 1))) return true;
    } else if (depth === 0 && (c === ';' || c === '{' || c === '}')) return false;
  }
  return false;
}

/** `[{ text, line }]` for `source`. */
export function shownTextInRust(source) {
  const { code, strings } = lex(source);
  const tests = testSpans(code);
  return strings
    .filter(({ at, text }) => isProse(text) && !tests.some(([a, b]) => at >= a && at < b) && !insideQuietCall(code, at))
    .map(({ at, text }) => ({ text: text.replace(/\{[^{}]*\}/g, '…').replace(/\s+/g, ' ').trim(), line: source.slice(0, at).split('\n').length }));
}

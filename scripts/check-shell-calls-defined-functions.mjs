#!/usr/bin/env node
/**
 * A shell script calls no function that nothing defines.
 *
 * sync-wasm-clients.sh called `wasm_source_stamp`, which no file defined: the function had been
 * renamed where it lives (scripts/lib/wasm-pkg.sh source_stamp) and this caller was missed. Bash
 * finds that out only when the line runs, and this one sat in an `if`, so the script carried on,
 * printed a warning nobody read, and left an empty stamp behind on every run.
 *
 * What is judged: every tracked `.sh` at the root and under scripts/. A word in command position
 * that is spelled like this repository's shell functions (lowercase words joined by underscores)
 * must be defined in the script itself or in a file it sources. Commands on PATH are not spelled
 * that way; the few that are stand in EXTERNAL, each with what it is.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Commands spelled like a function that are not one. */
export const EXTERNAL = new Map([['sw_vers', "macOS's own: the system's version"]]);

const FUNCTION_LIKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time', '!', '{']);
const WORD = /[A-Za-z0-9_.\/:@%+-]/;

/**
 * The words a script runs as commands, with their line numbers: read character by character, so
 * that a word inside a quoted string, an array, arithmetic, a `${...}` expansion, a comment or a
 * here-document is not taken for one, and a word inside `$(...)` is.
 */
export function commandWords(text) {
  const words = [];
  /** 'cmd' (a command may start), 'dq', 'sq', 'arith', 'array', 'brace', 'tick'. */
  const stack = ['cmd'];
  let expect = true;
  let line = 1;
  const heredocs = [];
  const top = () => stack[stack.length - 1];
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const ctx = top();
    if (c === '\n') {
      line += 1;
      if (ctx === 'cmd' || ctx === 'tick') expect = true;
      while (heredocs.length > 0 && (ctx === 'cmd' || ctx === 'tick')) {
        const end = heredocs.shift();
        // Skip to the line that is the delimiter and nothing else.
        for (;;) {
          const eol = text.indexOf('\n', i + 1);
          const body = text.slice(i + 1, eol === -1 ? text.length : eol);
          line += 1;
          i = eol === -1 ? text.length : eol;
          if (body.trim() === end || eol === -1) break;
        }
        i -= 0;
      }
      continue;
    }
    if (c === '\\') { i += 1; if (text[i] === '\n') line += 1; continue; }
    if (ctx === 'sq') { if (c === "'") stack.pop(); continue; }
    if (ctx === 'arith') { if (c === ')' && text[i + 1] === ')') { stack.pop(); i += 1; } else if (c === '(') stack.push('paren'); continue; }
    if (ctx === 'paren') { if (c === ')') stack.pop(); else if (c === '(') stack.push('paren'); continue; }
    if (c === '$' && text[i + 1] === '(' && text[i + 2] === '(') { stack.push('arith'); i += 2; continue; }
    if (c === '$' && text[i + 1] === '(') { stack.push('cmd'); expect = true; i += 1; continue; }
    if (c === '$' && text[i + 1] === '{') { stack.push('brace'); i += 1; continue; }
    if (c === '$' && text[i + 1] === "'") { stack.push('sq'); i += 1; continue; }
    if (c === '"') { if (ctx === 'dq') stack.pop(); else stack.push('dq'); if (ctx !== 'dq' && (ctx === 'cmd' || ctx === 'tick')) expect = false; continue; }
    if (ctx === 'dq') continue;
    if (c === "'") { stack.push('sq'); if (ctx === 'cmd' || ctx === 'tick') expect = false; continue; }
    if (ctx === 'brace') { if (c === '}') stack.pop(); continue; }
    if (ctx === 'array') { if (c === ')') stack.pop(); else if (c === '#' && /\s/.test(text[i - 1])) { while (text[i + 1] !== undefined && text[i + 1] !== '\n') i += 1; } continue; }
    if (c === '`') { if (ctx === 'tick') stack.pop(); else { stack.push('tick'); } expect = true; continue; }
    // A command context from here on.
    if (c === '#' && (i === 0 || /[\s;(]/.test(text[i - 1]))) { while (text[i + 1] !== undefined && text[i + 1] !== '\n') i += 1; continue; }
    if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && text[i - 1] !== '<') {
      const delimiter = /^<<-?[ \t]*(?:"([^"]+)"|'([^']+)'|\\?([A-Za-z_][A-Za-z0-9_]*))/.exec(text.slice(i, i + 200));
      if (delimiter) { heredocs.push(delimiter[1] ?? delimiter[2] ?? delimiter[3]); i += delimiter[0].length - 1; }
      continue;
    }
    if (c === ')') { if (stack.length > 1) stack.pop(); expect = false; continue; }
    if (c === '(') { stack.push('cmd'); expect = true; continue; }
    if (c === ';' || c === '&' || c === '|') { expect = true; continue; }
    if (c === '!' && expect) continue;
    if (c === '{' && expect) continue;
    if (c === '}') { expect = true; continue; }
    if (/\s/.test(c)) continue;
    if (!WORD.test(c)) { expect = false; continue; }
    let end = i;
    while (end < text.length && WORD.test(text[end])) end += 1;
    const word = text.slice(i, end);
    const next = text[end];
    i = end - 1;
    if (!expect) continue;
    if (next === '=' || (next === '+' && text[end + 1] === '=')) {
      // An assignment: an array's words are values, and a command may still follow the value.
      i = next === '=' ? end : end + 1;
      if (text[i + 1] === '(') { stack.push('array'); i += 1; continue; }
      // The value is not a command: a bare word is passed over here, a quoted or expanded one by its own context.
      while (text[i + 1] !== undefined && WORD.test(text[i + 1])) i += 1;
      continue;
    }
    if (KEYWORDS.has(word)) continue;
    if (next === ')') { i = end; expect = true; continue; } // a case pattern: its commands follow
    if (next === '(' && text[end + 1] === ')') { i = end + 1; expect = true; continue; } // a definition: its body follows
    if (next === '|' && /^(?:\|[^\s|)]+)+\)/.test(text.slice(end))) { i = text.indexOf(')', end); expect = true; continue; } // a|b) of a case
    words.push({ name: word, line });
    expect = false;
  }
  return words;
}

/** The functions `text` defines. */
export function definedIn(text) {
  return new Set([...text.matchAll(/^[ \t]*(?:function[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(\)/gm)].map((m) => m[1]));
}

/** The files `text` sources: the path each `source` or `.` line ends in, less what a variable or `$(...)` supplies. */
export function sourcedBy(text) {
  return [...text.matchAll(/^[ \t]*(?:source|\.)[ \t]+\S.*?([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.sh)\b/gm)].map((m) => m[1]);
}

/** Function-like words in command position, with their line numbers. */
export function callsIn(text) {
  return commandWords(text).filter((word) => FUNCTION_LIKE.test(word.name));
}

/** `script` and everything it sources, directly or not. */
export function closureOf(script, read, resolve) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    const text = read(file);
    if (text === null) return;
    seen.add(file);
    for (const named of sourcedBy(text)) {
      const found = resolve(named);
      if (found !== null) visit(found);
    }
  };
  visit(script);
  return [...seen];
}

/**
 * Every function-like call that nothing defines, as { file, name, line }. A script is judged with
 * everything it sources, and a sourced file with it: a library calls what its sourcer brought in.
 * A file nothing sources is an entry; one that only others source is judged only through them.
 */
export function undefinedCalls(scripts, read, resolve) {
  const closures = new Map(scripts.map((script) => [script, closureOf(script, read, resolve)]));
  const sourced = new Set([...closures].flatMap(([script, files]) => files.filter((file) => file !== script)));
  const found = new Map();
  for (const [entry, files] of closures) {
    if (sourced.has(entry)) continue;
    const defined = new Set(files.flatMap((file) => [...definedIn(read(file))]));
    for (const file of files) {
      for (const call of callsIn(read(file))) {
        if (!defined.has(call.name) && !EXTERNAL.has(call.name)) found.set(`${file}:${call.line}:${call.name}`, { file, ...call });
      }
    }
  }
  return [...found.values()];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tracked = execFileSync('git', ['ls-files', '--', '*.sh'], { cwd: ROOT, encoding: 'utf8' }).split('\n')
    .filter((path) => path !== '' && (!path.includes('/') || path.startsWith('scripts/')));
  const read = (file) => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), 'utf8') : null);
  // A sourced path is built from variables ("$WORKSPACE_ROOT/scripts/lib/x.sh"): its tail is matched against the tracked scripts.
  // A sourced path is built from variables ("$WORKSPACE_ROOT/scripts/lib/x.sh"): the longest tail of it that a tracked script ends in.
  const resolve = (named) => {
    const parts = named.split('/');
    for (let from = 0; from < parts.length; from += 1) {
      const tail = parts.slice(from).join('/');
      const found = tracked.find((path) => path === tail || path.endsWith(`/${tail}`));
      if (found !== undefined) return found;
    }
    return null;
  };
  const calls = undefinedCalls(tracked, read, resolve);
  for (const call of calls) console.error(`::error file=${call.file},line=${call.line}::${call.name} is called and nothing defines it`);
  if (calls.length > 0) {
    console.error('\nFAIL: a shell script calls a function that neither it nor a file it sources defines.');
    console.error('Define it, call it by the name it has, or, for a real command, name it in EXTERNAL (scripts/check-shell-calls-defined-functions.mjs).');
    process.exit(1);
  }
  console.log(`OK: ${tracked.length} shell script(s) call only functions they or their sourced files define.`);
}

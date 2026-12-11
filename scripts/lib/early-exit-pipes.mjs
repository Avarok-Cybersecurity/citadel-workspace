/**
 * Pipelines whose last reader stops reading at its answer, where that decides a result. Pure.
 *
 * `cmd | grep -q x` under `pipefail`: grep exits at the first match, a `cmd` still writing dies of
 * SIGPIPE, and pipefail reports the MATCH as a failure. A `printf` of a variable does it too once
 * the variable outgrows the pipe.
 */
import { shellCode, lineAt } from './shell-code.mjs';

// `|`, not `||`, and not `>|`; a continuation is already whitespace in the code.
const READER = /(?<![|>])\|&?\s*(?:LC_ALL=\S*\s+)?([ef]?grep|head|awk)\b((?:[^|;&\n)]|&(?!&))*)/g;

export const PIPEFAIL = /\bset\s+(?:-\w+\s+)*-\w*o\s+pipefail\b/;

/** Why this reader can stop before its writer has finished, or null. */
function stopsEarly(tool, args, source) {
  if (tool === 'head') return 'head';
  // The awk program is quoted, so it is read from the source. An `exit` in END has read it all.
  if (tool === 'awk') return /\bexit\b/.test(source.replace(/\bEND\s*\{[^}]*\}/g, '')) ? 'awk ... exit' : null;
  if (/(?:^|\s)(?:-[A-Za-z]*q|--quiet|--silent)/.test(args)) return `${tool} -q`;
  if (/(?:^|\s)(?:-[A-Za-z]*m\s*\d|--max-count)/.test(args)) return `${tool} -m`;
  // GNU grep stops at the first match when its output is /dev/null, as if it had been given -q.
  if (/(?:^|[^2])(?:>|&>)\s*\/dev\/null/.test(args)) return `${tool} >/dev/null`;
  return null;
}

/** @returns {{ line: number, reader: string, text: string }[]} */
export function earlyExitPipes(text) {
  const code = shellCode(text);
  const found = [];
  for (const m of code.matchAll(READER)) {
    const end = m.index + m[0].length;
    const reader = stopsEarly(m[1], m[2], text.slice(m.index, end));
    if (!reader) continue;
    // `|| true` discards the status, so only the output counts and that is whole. Not for -q,
    // whose status is all it has.
    const rest = code.slice(end).split(/[;\n]/, 1)[0];
    if (!/ (-q|>\/dev\/null)$/.test(reader) && /\|\|\s*(?:true|:)(?=\s|\)|$)/.test(m[0] + rest)) continue;
    const line = lineAt(text, m.index);
    found.push({ line, reader, text: text.split('\n')[line - 1].trim() });
  }
  return found;
}

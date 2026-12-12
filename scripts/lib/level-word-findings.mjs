/** What one file shows people that says "office", "room" or "node". Pure: the caller reads the file. */
import { levelWordsIn } from './level-words.mjs';
import { shownTextInRust } from './shown-text-rust.mjs';
import { callsShownAsText, shownTextInTs } from './shown-text-ts.mjs';

/**
 * A Markdown page's lines, without link targets, code spans and blocks in a programming language:
 * `[Chat](#/office/general)` says "Chat". A block with no language is a drawing, and is read.
 */
function shownTextInMarkdown(source) {
  const read = source.replace(/^```\w+[^\n]*\n[\s\S]*?^```/gm, (m) => m.replace(/[^\n]/g, ' '));
  return read.split('\n').map((line, i) => ({ text: line.replace(/\]\([^)]*\)/g, ']').replace(/`[^`]*`/g, '…').trim(), line: i + 1 }));
}

/** HTML outside tags, scripts, styles and comments; each piece with the line it starts on. */
function shownTextInHtml(source) {
  const blanked = source.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>|<[^>]*>/gi, (m) => m.replace(/[^\n]/g, ' '));
  return blanked.split('\n').map((text, i) => ({ text: text.replace(/\s+/g, ' ').trim(), line: i + 1 }));
}

function shownText(source, file) {
  if (/\.(rs|swift)$/.test(file)) return shownTextInRust(source);
  if (file.endsWith('.md')) return shownTextInMarkdown(source);
  if (file.endsWith('.html')) return shownTextInHtml(source);
  return shownTextInTs(source, file);
}

/** `[{ line, text }]`: each shown text holding one of the words, and each level id put into text. */
export function levelWordFindings(source, file) {
  const said = shownText(source, file).filter(({ text }) => levelWordsIn(text).length > 0);
  if (!/\.tsx?$/.test(file)) return said;
  const ids = callsShownAsText(source, file, 'getEntityTypeString')
    .map((line) => ({ line, text: 'getEntityTypeString(…) in text: a type name is an id ("Office"); show getEntityMetadata(…).label' }));
  return [...said, ...ids];
}

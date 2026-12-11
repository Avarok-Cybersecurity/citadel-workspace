/**
 * Shell text with everything that is not code blanked out. Pure.
 *
 * A gate that greps shell finds its pattern in comments, messages and quoted arguments. This keeps
 * every character's offset and line, and replaces quoted text, comments and heredoc bodies with
 * spaces, so a pattern can only match something the shell would run. A `$( )` inside double quotes
 * IS code and stays. The script a `bash -c '...'` is handed is quoted text, and is blanked.
 *
 * Throws on text that ends inside a quote or a substitution: a reader that lost its place would
 * call the rest of the file clean.
 */
const HEREDOC = /^<<(-?)[ \t]*(["']?)([A-Za-z_]\w*)\2/;

export function shellCode(text) {
  const out = text.split('');
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  // Innermost last: 'dq' a double-quoted string, 'sub' a `$( )` or `( )`, 'brace' a `${ }`,
  // 'case' a `case` up to its `esac`, where the `)` after a pattern closes nothing.
  const stack = [];
  const top = () => stack[stack.length - 1];
  const heredocs = [];
  const wordStart = (i) => i === 0 || /[\s;&|(]/.test(text[i - 1]);
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const quoted = top() === 'dq' || (top() === 'brace' && stack.includes('dq', stack.lastIndexOf('sub') + 1));
    if (c === '\\') {
      // A continuation is whitespace to the shell; an escaped character is never syntax.
      blank(i, i + 2);
      i += 2;
    } else if (c === '$' && text[i + 1] === '(') {
      stack.push('sub');
      i += 2;
    } else if (c === '$' && text[i + 1] === '{') {
      stack.push('brace');
      i += 2;
    } else if (c === '"') {
      if (top() === 'dq') stack.pop();
      else stack.push('dq');
      out[i++] = ' ';
    } else if (c === '}' && top() === 'brace') {
      stack.pop();
      i++;
    } else if (quoted) {
      blank(i, i + 1);
      i++;
    } else if (c === "'") {
      let end = i + 1;
      const escapes = text[i - 1] === '$';
      while (end < text.length && text[end] !== "'") end += escapes && text[end] === '\\' ? 2 : 1;
      if (end >= text.length) throw new Error(`unclosed ' from line ${lineAt(text, i)}`);
      blank(i, end + 1);
      i = end + 1;
    } else if (c === '#' && top() !== 'brace' && wordStart(i)) {
      const nl = text.indexOf('\n', i);
      const end = nl === -1 ? text.length : nl;
      blank(i, end);
      i = end;
    } else if (top() !== 'brace' && wordStart(i) && /^case\s/.test(text.slice(i, i + 5))) {
      stack.push('case');
      i += 4;
    } else if (top() === 'case' && wordStart(i) && /^esac\b/.test(text.slice(i, i + 5))) {
      stack.pop();
      i += 4;
    } else if (c === '(') {
      stack.push('sub');
      i++;
    } else if (c === ')') {
      if (top() === 'sub') stack.pop();
      else if (top() !== 'case') throw new Error(`unmatched ) at line ${lineAt(text, i)}`);
      i++;
    } else if (c === '<' && text.startsWith('<<<', i)) {
      i += 3;
    } else if (c === '<' && HEREDOC.test(text.slice(i, i + 80))) {
      const [all, dash, , word] = HEREDOC.exec(text.slice(i, i + 80));
      heredocs.push({ word, dash: dash === '-' });
      i += all.length;
    } else if (c === '\n' && heredocs.length > 0) {
      i++;
      for (const { word, dash } of heredocs.splice(0)) {
        for (;;) {
          if (i >= text.length) throw new Error(`unclosed heredoc ${word}`);
          const nl = text.indexOf('\n', i);
          const end = nl === -1 ? text.length : nl;
          const line = dash ? text.slice(i, end).replace(/^\t+/, '') : text.slice(i, end);
          blank(i, end);
          i = end + 1;
          if (line === word) break;
        }
      }
    } else i++;
  }
  if (stack.length > 0) throw new Error(`ends inside ${top()}`);
  return out.join('');
}

export const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

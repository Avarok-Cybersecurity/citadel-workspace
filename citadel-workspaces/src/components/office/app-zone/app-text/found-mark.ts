/**
 * Shows where a word is in a field that does not have the keyboard: browsers draw a field's own
 * selection only while it does. The line it is on is written again behind the field, in the field's
 * own type, with the word marked and everything else unseen; it moves as the field is scrolled.
 */
export interface Found { readonly from: number; readonly length: number }

/** Room kept round the word when it is brought into view. */
const ROOM: number = 48;

function follow(behind: HTMLElement, field: HTMLTextAreaElement): void {
  behind.style.transform = `translate3d(${-field.scrollLeft}px, ${-field.scrollTop}px, 0)`;
}

/** Marks it and brings it into view; answers what takes the mark away. */
export function markFound(behind: HTMLElement, field: HTMLTextAreaElement, { from, length }: Found, wraps: boolean): () => void {
  const text: string = field.value;
  const lineStart: number = text.lastIndexOf('\n', from - 1) + 1;
  const lineEnd: number = text.indexOf('\n', from) === -1 ? text.length : text.indexOf('\n', from);
  // Lines that do not wrap are all one height, so those above need not be written; those that do are measured by writing them.
  const above: number = wraps ? 0 : text.slice(0, lineStart).split('\n').length - 1;
  const word: HTMLElement = document.createElement('mark');
  word.textContent = text.slice(from, from + length);
  const style: CSSStyleDeclaration = getComputedStyle(field);
  Object.assign(behind.style, { width: `${field.clientWidth}px`, paddingTop: `${parseFloat(style.paddingTop) + above * parseFloat(style.lineHeight)}px`, whiteSpace: wraps ? 'pre-wrap' : 'pre' });
  behind.replaceChildren(text.slice(wraps ? 0 : lineStart, from), word, text.slice(from + length, lineEnd));
  const [top, left]: readonly [number, number] = [word.offsetTop, word.offsetLeft];
  if (top < field.scrollTop || top + word.offsetHeight > field.scrollTop + field.clientHeight) field.scrollTop = top - field.clientHeight / 2;
  if (left < field.scrollLeft || left + word.offsetWidth > field.scrollLeft + field.clientWidth) field.scrollLeft = Math.max(0, left - ROOM);
  const move = (): void => follow(behind, field);
  move();
  field.addEventListener('scroll', move);
  return (): void => { field.removeEventListener('scroll', move); behind.replaceChildren(); };
}

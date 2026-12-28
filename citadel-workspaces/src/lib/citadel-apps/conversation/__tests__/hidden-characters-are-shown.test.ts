/** What an app sends is shown as written, and what it hides in it is shown too. */
import { describe, expect, it } from 'vitest';
import { visibleLine, visibleText } from '../visible-text';

describe('text an app sends', () => {
  it('names a character that changes the direction or shows nothing', () => {
    expect(visibleText('pay\u202egnp.exe')).toBe('pay[U+202E]gnp.exe');
    expect(visibleText('a\u200bb\u2066c\u00add\ufeff')).toBe('a[U+200B]b[U+2066]c[U+00AD]d[U+FEFF]');
    expect(visibleText('x\u0007\u0000\u{e0041}\ufe0f')).toBe('x[U+0007][U+0000][U+E0041][U+FE0F]');
    expect(visibleText('lone \ud800 half')).toBe('lone [U+D800] half');
  });

  it('keeps lines, tabs, other scripts and joined emoji (control: a joiner between letters is named)', () => {
    expect(visibleText('one\r\n\ttwo\nthree')).toBe('one\n\ttwo\nthree');
    expect(visibleText('שלום مرحبا 中文 👩‍💻 ❤️ 👍🏽')).toBe('שלום مرحبا 中文 👩‍💻 ❤️ 👍🏽');
    expect(visibleText('a\u200db')).toBe('a[U+200D]b');
  });

  it('puts a name or a heading on one line', () => {
    expect(visibleLine('dgx\n  online\u2028now')).toBe('dgx online now');
  });
});

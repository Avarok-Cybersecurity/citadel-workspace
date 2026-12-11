import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The sign-out on a live session's card is a real 44x44 target of its own.
 *
 * Source-level, because jsdom lays nothing out. It was a 14px dot on the card's corner: a thumb landed on
 * the card underneath and opened the workspace instead. Sized in px, not rem (the root font is 14px, so
 * w-11 is 38px), on the BUTTON itself, and in the card's row rather than laid over its edge.
 */
const src: string = readFileSync(join(__dirname, '..', 'OrphanSessionIcon.tsx'), 'utf8');
// The disconnect button's own opening tag only: from the last `<button` before
// its testid up to that testid. A wider window reached the avatar, whose
// `w-6 h-6 rounded-full` is fine there and made this test fail correct code.
const end: number = src.indexOf('data-testid={`disconnect-button-');
const start: number = src.lastIndexOf('<button', end);
const button: string = src.slice(start, end);

describe("a live session's sign-out", () => {
  it('is an explicit 44px box on the button element', () => {
    expect(button).toMatch(/h-\[44px\] w-\[44px\]/);
  });
  it('does not rely on a pseudo-element for its hit area', () => {
    expect(button).not.toMatch(/before:-inset/);
  });
  it('is laid out beside the card, never over its corner', () => {
    expect(button).not.toMatch(/absolute|-top-|-right-/);
  });
});

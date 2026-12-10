/**
 * test:file-transfer clicked a page-wide Download item: with the menus of earlier files still in
 * the DOM it matched two or three, and every download after the first failed on strict mode. The
 * click is now scoped to the menu its own trigger controls, and refuses any choice.
 */
import { describe, it, expect } from 'vitest';
import { controlledContentSelector, requireExactlyOne } from '../menu-scope.js';

describe('scoping a click to one file menu', () => {
  it('selects the content the open trigger names', () => {
    expect(controlledContentSelector('radix-:r1a:', 'transfer-1.txt')).toBe('[id="radix-:r1a:"]');
  });

  it('fails when the trigger names no menu, rather than falling back to the whole page', () => {
    expect(() => controlledContentSelector(null, 'transfer-1.txt')).toThrow(/transfer-1\.txt: the open menu trigger names no menu/);
    expect(() => controlledContentSelector('  ', 'transfer-1.txt')).toThrow(/names no menu/);
  });

  it('refuses an id that would break out of the selector', () => {
    expect(() => controlledContentSelector('a"] , [data-testid="x', 'f')).toThrow(/cannot be used as a selector/);
  });

  it('accepts exactly one element and refuses none or several', () => {
    expect(() => requireExactlyOne(1, 'Download')).not.toThrow();
    expect(() => requireExactlyOne(0, 'Download')).toThrow('Download resolved to 0 elements, expected exactly 1');
    expect(() => requireExactlyOne(2, 'Download')).toThrow('Download resolved to 2 elements, expected exactly 1');
    expect(() => requireExactlyOne(3, 'Download')).toThrow(/resolved to 3 elements/);
  });
});

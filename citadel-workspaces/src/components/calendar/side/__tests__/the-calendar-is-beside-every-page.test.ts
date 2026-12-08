/** Where the Calendar beside the page is drawn (side-layout.ts). */
import { describe, expect, it } from 'vitest';
import { sideShown } from '../side-layout';

describe('the Calendar beside the page', () => {
  it('is a column on a wide screen unless put away', () => {
    expect(sideShown(true, false, 0)).toBe('column');
    expect(sideShown(true, true, 0)).toBe('none');
  });
  it('is a sheet one tap away on a narrower one', () => {
    expect(sideShown(false, false, 0)).toBe('sheet');
    expect(sideShown(false, true, 0)).toBe('sheet');
  });
  it('steps aside for a page that needs the full width', () => {
    expect(sideShown(true, false, 1)).toBe('none');
    expect(sideShown(false, false, 2)).toBe('none');
  });
});

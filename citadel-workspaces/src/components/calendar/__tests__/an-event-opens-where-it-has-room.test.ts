/**
 * An event's details open beside its chip only where that side holds the whole popover (360px, an
 * 8px gap and a 12px margin), otherwise below it. An Agenda row spans the page, so it opens below:
 * put beside it, the popover was pushed off the screen's left edge, over the sidebar.
 */
import { describe, expect, it } from 'vitest';
import { sideFor } from '../EventPopover';

describe('where an event opens', () => {
  it('opens to the right of a narrow chip with room there, and to the left of one at the right edge', () => {
    expect(sideFor({ left: 300, right: 420 }, 1280, true)).toBe('right');
    expect(sideFor({ left: 1100, right: 1240 }, 1280, true)).toBe('left');
  });

  it('opens below a row that spans the page, which has room on neither side', () => {
    expect(sideFor({ left: 220, right: 1260 }, 1280, true)).toBe('bottom');
  });

  it('opens below on a phone', () => {
    expect(sideFor({ left: 10, right: 120 }, 390, false)).toBe('bottom');
  });
});

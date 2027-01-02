import { describe, expect, it } from 'vitest';
import { withOpened } from '../desk-memory';
import { deskReducer } from '../window-reducer';
import { EMPTY_DESK, openAbout, type Area, type DeskState } from '../window-types';

const AREA: Area = { w: 1280, h: 760 };

describe('About on the desktop', () => {
  it('is one window, however often it is asked for', () => {
    const once: DeskState = deskReducer(EMPTY_DESK, openAbout, AREA);
    const twice: DeskState = deskReducer(once, openAbout, AREA);
    expect(twice.windows.map((w) => w.app)).toEqual([{ kind: 'about' }]);
  });

  it('is never among the apps opened lately', () => {
    expect(withOpened([], { kind: 'about' }, 1)).toEqual([]);
    expect(withOpened([], { kind: 'files' }, 1)).toHaveLength(1);
  });
});

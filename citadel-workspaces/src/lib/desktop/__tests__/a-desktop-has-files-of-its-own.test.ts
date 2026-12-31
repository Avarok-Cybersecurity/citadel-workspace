/** Where a desktop's files are, what a new one is called, and which icons are chosen. Pure rules. */
import { describe, expect, it } from 'vitest';
import { freeName, homeFor, stemEnd } from '../desk-files';
import { aimedAt, livingOf, NONE_CHOSEN, pressed, stepped, type Chosen } from '../icon-choice';
import { gridFor, laidOut, type Layout } from '../icon-grid';

const step = (nodeId: string, name: string): { nodeId: string; name: string } => ({ nodeId, name });

describe('a desktop\'s folder', () => {
  it('is named for the space and the one it is in, so two rooms of one name do not share it', () => {
    expect(homeFor([step('w', 'Halden'), step('o', 'Ops'), step('r', 'Lab')])).toBe('/Desktop/Ops - Lab');
    expect(homeFor([step('w', 'Halden'), step('o', 'R&D'), step('r', 'Lab')])).toBe('/Desktop/R&D - Lab');
    expect(homeFor([step('w', 'Halden')])).toBe('/Desktop/Halden');
    expect(homeFor([])).toBeNull();
  });

  it('is one folder whatever the space is called', () => {
    expect(homeFor([step('w', '../a/b\\c')])).toBe('/Desktop/..-a-b-c');
    expect(homeFor([step('w', '..')])).toBe('/Desktop/Space');
    expect(homeFor([step('w', '  ')])).toBe('/Desktop/Space');
    expect((homeFor([step('w', 'x'.repeat(900))]) ?? '').length).toBeLessThan(200);
  });

  it('gives a new file a name that is free, the number before its extension', () => {
    expect(freeName('Untitled note.note', new Set())).toBe('Untitled note.note');
    expect(freeName('Untitled note.note', new Set(['Untitled note.note', 'Untitled note 2.note']))).toBe('Untitled note 3.note');
    expect(freeName('New folder', new Set(['New folder']))).toBe('New folder 2');
  });

  it('has the name chosen up to its extension while it is renamed', () => {
    expect(stemEnd('Plan.v2.docx')).toBe('Plan.v2'.length);
    expect(stemEnd('.profile')).toBe('.profile'.length);
    expect(stemEnd('New folder')).toBe('New folder'.length);
  });
});

describe('the icons that are chosen', () => {
  const layout: Layout = laidOut([], ['a', 'b', 'c'], gridFor({ w: 900, h: 700 }, false, 3));
  const ab: Chosen = pressed(pressed(NONE_CHOSEN, 'a', false), 'b', true);
  it('are the one pressed, or one more or less with a key held', () => {
    expect(ab).toEqual({ keys: ['a', 'b'], at: 'b' });
    expect(pressed(ab, 'a', true)).toEqual({ keys: ['b'], at: 'a' });
    expect(pressed(ab, 'c', false)).toEqual({ keys: ['c'], at: 'c' });
  });
  it('stay chosen when the menu is asked for on one of them, and change when it is asked for on another', () => {
    expect(aimedAt(ab, 'a')).toEqual({ keys: ['a', 'b'], at: 'a' });
    expect(aimedAt(ab, 'c')).toEqual({ keys: ['c'], at: 'c' });
  });
  it('follow the arrow keys, one more each time with Shift', () => {
    expect(stepped(pressed(NONE_CHOSEN, 'a', false), layout, { c: 0, r: 1 }, false)).toEqual({ keys: ['b'], at: 'b' });
    expect(stepped(ab, layout, { c: 0, r: 1 }, true)).toEqual({ keys: ['a', 'b', 'c'], at: 'c' });
  });
  it('are only ones that are there', () => {
    expect(livingOf(ab, ['b', 'c'])).toEqual({ keys: ['b'], at: 'b' });
    expect(livingOf(ab, ['a', 'b', 'c'])).toBe(ab);
    expect(livingOf(ab, [])).toEqual(NONE_CHOSEN);
  });
});

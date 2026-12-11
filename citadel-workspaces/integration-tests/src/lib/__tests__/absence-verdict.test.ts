/**
 * test:revfs:peer printed "Bob sees gone: PASS" in a run where Bob never saw the folder:
 * an empty listing is also what a deletion that never needed to arrive looks like.
 */
import { describe, it, expect } from 'vitest';
import { absenceShowsDeletion } from '../absence-verdict.js';

describe('absenceShowsDeletion', () => {
  it('passes when the item was listed and then went', () => {
    expect(absenceShowsDeletion(true, true)).toBe(true);
  });

  it('fails when the item never arrived, however absent it is now', () => {
    expect(absenceShowsDeletion(false, true)).toBe(false);
  });

  it('fails when the item is still listed', () => {
    expect(absenceShowsDeletion(true, false)).toBe(false);
  });
});

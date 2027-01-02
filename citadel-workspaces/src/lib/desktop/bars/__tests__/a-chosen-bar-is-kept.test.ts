/** The start bar an account chose, as it is read back: old, broken and newer values are all safe, and none is rewritten by being read. */
import { describe, expect, it } from 'vitest';
import { BAR_IDS, FIRST_BAR } from '../bar-spec';
import { barOf, keptBarRecord, readKeptBar, type KeptBar } from '../kept-bar';

describe('a kept bar', () => {
  it('comes back as it was chosen', () => {
    for (const id of BAR_IDS) expect(barOf(readKeptBar(keptBarRecord(id)))).toBe(id);
  });
  it('nothing kept, and anything that is not a record of this kind, is "never chose": the first bar', () => {
    const unreadable: unknown[] = [undefined, null, 'sill', 7, [], {}, { bar: 'sill' }, { store_version: 0, bar: 'sill' }, { store_version: 1 }, { store_version: 1, bar: 7 }, { store_version: 1, bar: '<b>' }, { store_version: 1, bar: 'x'.repeat(41) }];
    for (const value of unreadable) {
      expect(readKeptBar(value)).toBeNull();
      expect(barOf(readKeptBar(value))).toBe(FIRST_BAR);
    }
  });
  it('a bar from a newer client is kept by its id and drawn as the first bar here', () => {
    const kept: KeptBar = readKeptBar({ store_version: 3, bar: 'orbit', more: true });
    expect(kept).toBe('orbit');
    expect(barOf(kept)).toBe(FIRST_BAR);
  });
  it('the first bar is Baseline', () => expect(FIRST_BAR).toBe('baseline'));
});

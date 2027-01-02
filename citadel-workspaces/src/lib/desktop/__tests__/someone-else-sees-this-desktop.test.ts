import { describe, expect, it } from 'vitest';
import { SEEINGS, seenByOthers, waysSeen, type Seeing } from '../seen-by-others';

describe('is someone else seeing this desktop?', () => {
  it('nobody, while none of the ways holds', () => {
    expect([waysSeen({ screenShared: false }), seenByOthers([])]).toEqual([[], false]);
  });
  it('yes while this page sends its screen in a call', () => {
    expect(waysSeen({ screenShared: true })).toEqual(['screen']);
    expect(seenByOthers(waysSeen({ screenShared: true }))).toBe(true);
  });
  it.each(SEEINGS)('yes while it is seen by way of %s, alone', (way: Seeing) => {
    expect(seenByOthers([way])).toBe(true);
  });
  it('the ways are a shared screen, a lent view, a lent keyboard and a recording', () => {
    expect(SEEINGS).toEqual(['screen', 'view', 'keyboard', 'recording']);
  });
});

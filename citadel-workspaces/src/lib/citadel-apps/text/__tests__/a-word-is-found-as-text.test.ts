import { describe, expect, it } from 'vitest';
import { countSaid, countText, nextPlace, placesOf } from '../text-search';

describe('looking through a text', () => {
  it('counts lines and words as a person does', () => {
    expect(countText('')).toEqual({ lines: 1, words: 0 });
    expect(countText('one two\n\n  three\u00a0four\n')).toEqual({ lines: 4, words: 4 });
    expect([countSaid({ lines: 1, words: 1 }), countSaid({ lines: 1200, words: 0 })]).toEqual(['1 line · 1 word', '1,200 lines · 0 words']);
  });
  it('finds a word in any case, as text and never as a pattern', () => {
    expect(placesOf('Rota rota ROTA', 'rota')).toEqual([0, 5, 10]);
    expect(placesOf('a.b axb a.b', 'a.b')).toEqual([0, 8]);
    expect(placesOf('(x) [', '[')).toEqual([4]);
    expect(placesOf('text', '')).toEqual([]);
    // A letter whose lower case is longer moves nothing after it.
    expect(placesOf('İİ word', 'word')).toEqual([3]);
  });
  it('goes round at either end', () => {
    expect([nextPlace([3, 9], 4, false), nextPlace([3, 9], 10, false), nextPlace([3, 9], 9, true), nextPlace([3, 9], 3, true)]).toEqual([1, 0, 0, 1]);
  });
});

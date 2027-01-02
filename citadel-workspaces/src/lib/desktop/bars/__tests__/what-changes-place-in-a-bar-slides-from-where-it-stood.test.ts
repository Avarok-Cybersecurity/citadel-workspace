/**
 * An app that is suspended leaves the windows of a bar and stands by the clock; resumed, it
 * leaves the clock and stands among the windows. What comes starts from where what left stood,
 * however far that is, and even when it comes into a box that holds several. What comes with
 * nothing having left only appears. Pure: places in, movements out.
 */
import { describe, expect, it } from 'vitest';
import { SLIDE_LEAST_PX, SLIDE_MEMORY_MS, slides, type Gone, type Place, type Slides } from '../slides';

const win = (left: number, ...ids: string[]): Place => ({ kind: 'window', ids, left });
const zz = (left: number, ...ids: string[]): Place => ({ kind: 'suspended', ids, left });

describe('what changes place in a bar', () => {
  it('a suspended app starts from where its window stood', () => {
    const got: Slides = slides([win(100, '1'), win(320, '2')], [win(100, '1'), zz(900, 'a')], [], 0);
    expect(got.arrivals).toEqual([{ place: 1, from: 320 - 900 }]);
  });
  it('a resumed app starts from where its box stood, whatever its window is called now', () => {
    const got: Slides = slides([win(100, '1'), zz(900, 'a')], [win(100, '1'), win(320, '7')], [], 0);
    expect(got.arrivals).toEqual([{ place: 1, from: 900 - 320 }]);
  });
  it('one that comes into the box of the rest moves that box', () => {
    const got: Slides = slides([win(100, '1'), win(320, '2'), zz(900, 'a', 'b')], [win(100, '1'), zz(900, 'c', 'a', 'b')], [], 0);
    expect(got.arrivals).toEqual([{ place: 1, from: 320 - 900 }]);
  });
  it('what stays in its kind does not move: a box that joins the rest, a window that joins its app\'s others', () => {
    expect(slides([zz(850, 'a'), zz(900, 'b')], [zz(900, 'a', 'b')], [], 0).arrivals).toEqual([]);
    expect(slides([win(100, '1'), win(200, '2')], [win(100, '1', '2')], [], 0).arrivals).toEqual([]);
  });
  it('a window that left a moment ago is still where the app comes from, and only once', () => {
    const first: Slides = slides([win(100, '1'), win(320, '2')], [win(100, '1')], [], 1000);
    expect(first.arrivals).toEqual([]);
    expect(first.gone).toEqual([{ kind: 'window', left: 320, at: 1000 }]);
    const second: Slides = slides([win(100, '1')], [win(100, '1'), zz(900, 'a')], first.gone, 1000 + SLIDE_MEMORY_MS - 1);
    expect(second.arrivals).toEqual([{ place: 1, from: -580 }]);
    expect(second.gone).toEqual([]);
  });
  it('after that moment it only appears', () => {
    const gone: Gone[] = [{ kind: 'window', left: 320, at: 1000 }];
    const got: Slides = slides([win(100, '1')], [win(100, '1'), zz(900, 'a')], gone, 1000 + SLIDE_MEMORY_MS);
    expect(got.arrivals).toEqual([{ place: 1, from: null }]);
    expect(got.gone).toEqual([]);
  });
  it('a suspended app that comes with no window having left appears; a new window is simply there', () => {
    expect(slides([win(100, '1')], [win(100, '1'), zz(900, 'a')], [], 0).arrivals).toEqual([{ place: 1, from: null }]);
    expect(slides([win(100, '1')], [win(100, '1'), win(200, '2')], [], 0).arrivals).toEqual([]);
  });
  it('of two that left, the later one is where the next comes from', () => {
    const gone: Gone[] = [{ kind: 'window', left: 100, at: 10 }, { kind: 'window', left: 320, at: 20 }];
    expect(slides([], [zz(900, 'a')], gone, 30).arrivals).toEqual([{ place: 0, from: -580 }]);
  });
  it('what would move less than a few pixels appears where it is', () => {
    expect(slides([win(900 + SLIDE_LEAST_PX - 1, '2')], [zz(900, 'a')], [], 0).arrivals).toEqual([{ place: 0, from: null }]);
  });
});

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PICTURE_LIMITS, type PictureTaker, type WindowHolds } from '@/lib/desktop/bars/window-pictures';
import { useWindowPictures, type PicturesAsked } from '../use-window-pictures';

/**
 * The taker is the hook's only way to the page, and it is replaced here: what is under test is
 * WHEN a picture is taken and let go, which no browser is needed for. How one is made is the
 * browser checks' (scripts/lib/polish-harness/checks-start-bars-pictures.mjs).
 */
interface Fake { readonly taker: { -readonly [K in keyof PictureTaker<string, string>]: PictureTaker<string, string>[K] }; readonly taken: number[]; readonly freed: string[]; holds: (id: number) => WindowHolds; finish: (() => void) | null; slow: boolean }
function fake(): Fake {
  const taken: number[] = [];
  const freed: string[] = [];
  const one: Fake = {
    taken, freed, finish: null, slow: false,
    holds: (): WindowHolds => ({ elements: 10, frames: 0, closedCanvases: 0 }),
    taker: {
      find: (id: number): string => `w${id}`,
      holds: (window: string): WindowHolds => one.holds(Number(window.slice(1))),
      take: (window: string): Promise<string | null> => {
        const id: number = Number(window.slice(1));
        taken.push(id);
        const picture: string = `picture ${taken.length} of ${id}`;
        if (!one.slow) return Promise.resolve(picture);
        return new Promise((resolve: (p: string) => void): void => { one.finish = (): void => resolve(picture); });
      },
      free: (picture: string): void => { freed.push(picture); },
    },
  };
  return one;
}
const asked = (over: Partial<PicturesAsked>): PicturesAsked => ({ open: [1, 2, 3], front: 1, seen: false, limits: PICTURE_LIMITS, leaveMs: 100, restMs: 1000, ...over });
const pass = async (ms: number): Promise<void> => { await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('the pictures of windows', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('when the desktop has rested, the window in front is pictured and then each other one, once, and none again however long they stay', async () => {
    const f: Fake = fake();
    const { result } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(999);
    expect(f.taken).toEqual([]);
    await pass(1);
    expect([f.taken, result.current(1), result.current(3)]).toEqual([[1, 2, 3], 'picture 1 of 1', 'picture 3 of 3']);
    await pass(60_000);
    expect(f.taken).toEqual([1, 2, 3]);
  });

  it('a window behind that could not be pictured at rest is not tried again at every rest', async () => {
    const f: Fake = fake();
    const found: number[] = [];
    const find: (id: number) => string | null = f.taker.find;
    f.taker.find = (id: number): string | null => { found.push(id); return id === 3 ? null : find(id); };
    const { rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    rerender(asked({ front: 2 }));
    await pass(1100);
    rerender(asked({ front: 1 }));
    await pass(1100);
    expect(found.filter((id: number): boolean => id === 3)).toEqual([3]);
  });

  it('a window that is left is pictured as it was left, and its older picture is let go', async () => {
    const f: Fake = fake();
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    rerender(asked({ front: 2 }));
    await pass(100);
    expect([f.taken, result.current(1), f.freed]).toEqual([[1, 2, 3, 1], 'picture 4 of 1', ['picture 1 of 1']]);
  });

  it('a window put away is pictured too: nothing is in front after it', async () => {
    const f: Fake = fake();
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    rerender(asked({ front: null }));
    await pass(100);
    expect([f.taken, result.current(1)]).toEqual([[1], 'picture 1 of 1']);
  });

  it('a window passed through quickly is pictured on leaving, and its rest is not waited for', async () => {
    const f: Fake = fake();
    const { rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    rerender(asked({ front: 2 }));
    await pass(50);
    rerender(asked({ front: 3 }));
    await pass(100);
    expect(f.taken).toEqual([2]);
  });

  it('a closed window takes its picture with it', async () => {
    const f: Fake = fake();
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    rerender(asked({ open: [2, 3], front: 2 }));
    await pass(100);
    expect([result.current(1), f.freed, f.taken]).toEqual([null, ['picture 1 of 1'], [1, 2, 3]]);
  });

  it('a window with a frame in it is never pictured, and an older picture of it goes', async () => {
    const f: Fake = fake();
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    f.holds = (id: number): WindowHolds => ({ elements: 10, frames: id === 1 ? 1 : 0, closedCanvases: 0 });
    rerender(asked({ front: 2 }));
    await pass(100);
    expect([f.taken, result.current(1), f.freed]).toEqual([[1, 2, 3], null, ['picture 1 of 1']]);
  });

  it('when someone else begins to see the desktop, every picture goes at once and none is taken', async () => {
    const f: Fake = fake();
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    rerender(asked({ seen: true }));
    expect([result.current(1), result.current(2), f.freed]).toEqual([null, null, ['picture 1 of 1', 'picture 2 of 2', 'picture 3 of 3']]);
    rerender(asked({ seen: true, front: 2 }));
    await pass(5000);
    expect(f.taken).toEqual([1, 2, 3]);
  });

  it('a picture still being made when someone begins to look is let go, not kept', async () => {
    const f: Fake = fake();
    f.slow = true;
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    rerender(asked({ seen: true }));
    await act(async (): Promise<void> => { f.finish?.(); await Promise.resolve(); });
    expect([result.current(1), f.freed]).toEqual([null, ['picture 1 of 1']]);
  });

  it('when nobody else is looking any more, the windows are pictured afresh after a rest', async () => {
    const f: Fake = fake();
    const { result, rerender } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({ seen: true }) });
    await pass(5000);
    expect(f.taken).toEqual([]);
    rerender(asked({ seen: false }));
    await pass(1000);
    expect([f.taken, result.current(1)]).toEqual([[1, 2, 3], 'picture 1 of 1']);
    // And again after someone looked a second time: what was tried before does not count.
    rerender(asked({ seen: true }));
    rerender(asked({ seen: false }));
    await pass(1000);
    expect(f.taken).toEqual([1, 2, 3, 1, 2, 3]);
  });

  it('when the Shelf goes, every picture is let go', async () => {
    const f: Fake = fake();
    const { unmount } = renderHook((p: PicturesAsked) => useWindowPictures(f.taker, p), { initialProps: asked({}) });
    await pass(1000);
    unmount();
    expect(f.freed).toEqual(['picture 1 of 1', 'picture 2 of 2', 'picture 3 of 3']);
  });
});

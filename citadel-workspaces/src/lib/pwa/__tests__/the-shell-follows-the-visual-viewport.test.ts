import { describe, expect, it } from 'vitest';
import { shellBoxFor, startKeyboardInsetTracking, type ShellBox, type ShellBoxSink } from '../keyboard-inset';

/**
 * A visual viewport is an EventTarget with three numbers; this is one, driven by the test the way
 * iOS drives the real one (a resize when the keyboard opens, a scroll when Safari pans). Not a mock
 * of the logic: the same listener and the same sink interface the app uses.
 */
class FakeViewport extends EventTarget {
  height: number = 844;
  offsetTop: number = 0;
  scale: number = 1;
  width: number = 390;
  set(next: { height?: number; offsetTop?: number; scale?: number }, event: 'resize' | 'scroll'): void {
    Object.assign(this, next);
    this.dispatchEvent(new Event(event));
  }
}

const recording = (): ShellBoxSink & { seen: (ShellBox | null)[] } => {
  const seen: (ShellBox | null)[] = [];
  return { seen, publish: (box: ShellBox | null): void => { seen.push(box); }, say: (): void => undefined };
};

describe('the shell box', () => {
  it('is the visual viewport, rounded, at its offset', () => {
    expect(shellBoxFor({ height: 471.6, offsetTop: 301.2, scale: 1 })).toEqual({ height: 472, top: 301 });
  });

  it('is cleared while the person has pinch-zoomed, so zooming never reflows the shell', () => {
    expect(shellBoxFor({ height: 422, offsetTop: 120, scale: 2 })).toBeNull();
  });

  it('never sits above the layout viewport (iOS reports a negative offset while rubber-banding)', () => {
    expect(shellBoxFor({ height: 844, offsetTop: -12, scale: 1 })?.top).toBe(0);
  });
});

describe('tracking the keyboard', () => {
  it('shrinks onto the keyboard, follows the pan, and returns exactly to where it started', () => {
    const viewport: FakeViewport = new FakeViewport();
    const sink: ReturnType<typeof recording> = recording();
    const stop: () => void = startKeyboardInsetTracking(viewport as unknown as VisualViewport, sink, { layoutHeight: (): number => 844, touch: (): boolean => true });
    const before: ShellBox | null | undefined = sink.seen.at(-1);
    viewport.set({ height: 480 }, 'resize');
    viewport.set({ offsetTop: 280 }, 'scroll');
    expect(sink.seen.at(-1)).toEqual({ height: 480, top: 280 });
    viewport.set({ height: 844, offsetTop: 0 }, 'resize');
    expect(sink.seen.at(-1)).toEqual(before);
    stop();
    expect(sink.seen.at(-1)).toBeNull();
    viewport.set({ height: 300 }, 'resize');
    expect(sink.seen.at(-1)).toBeNull();
  });

  it('does nothing where there is no visual viewport', () => {
    const sink: ReturnType<typeof recording> = recording();
    startKeyboardInsetTracking(null, sink)();
    expect(sink.seen).toEqual([]);
  });
});

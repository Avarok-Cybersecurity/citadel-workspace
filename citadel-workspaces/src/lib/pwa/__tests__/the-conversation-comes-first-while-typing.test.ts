import { describe, expect, it } from 'vitest';
import { keyboardJudge, KEYBOARD_SHRINK_PX, TIGHT_BELOW_PX, type KeyboardState, type ViewRoom } from '../keyboard-state';
import { startKeyboardInsetTracking, type ShellBox, type ShellBoxSink } from '../keyboard-inset';

/** Heights read off real Safari with the driver's watch line (docs/TESTING.md), in CSS px. */
const SE_PORTRAIT: { width: number; full: number; typing: number; } = { width: 375, full: 547, typing: 321 };
const SE_LANDSCAPE: { width: number; full: number; typing: number; } = { width: 667, full: 325, typing: 81 };

const room = (width: number, visualHeight: number, layoutHeight: number, touch: boolean = true): ViewRoom => ({ width, visualHeight, layoutHeight, touch, scale: 1 });

describe('whether the software keyboard is open, from measured height alone', () => {
  it('is open when the visible page is much shorter than the page (iOS: the layout viewport keeps its height)', () => {
    const judge: (room: ViewRoom) => KeyboardState = keyboardJudge();
    expect(judge(room(SE_PORTRAIT.width, SE_PORTRAIT.full, SE_PORTRAIT.full))).toBe<KeyboardState>('closed');
    expect(judge(room(SE_PORTRAIT.width, SE_PORTRAIT.typing, SE_PORTRAIT.full))).toBe<KeyboardState>('open');
    expect(judge(room(SE_PORTRAIT.width, SE_PORTRAIT.full, SE_PORTRAIT.full))).toBe<KeyboardState>('closed');
  });

  it('is open where the keyboard shrinks the page itself (Android), against the tallest this width has been', () => {
    const judge: (room: ViewRoom) => KeyboardState = keyboardJudge();
    expect(judge(room(412, 780, 780))).toBe<KeyboardState>('closed');
    expect(judge(room(412, 440, 440))).toBe<KeyboardState>('open');
  });

  it('is tight when little is left, whatever the device: landscape with the keyboard up', () => {
    const judge: (room: ViewRoom) => KeyboardState = keyboardJudge();
    judge(room(SE_LANDSCAPE.width, SE_LANDSCAPE.full, SE_LANDSCAPE.full));
    expect(judge(room(SE_LANDSCAPE.width, SE_LANDSCAPE.typing, SE_LANDSCAPE.full))).toBe<KeyboardState>('tight');
    expect(SE_LANDSCAPE.typing).toBeLessThan(TIGHT_BELOW_PX);
    expect(SE_PORTRAIT.typing).toBeGreaterThanOrEqual(TIGHT_BELOW_PX);
  });

  it('does not take a browser bar sliding away, or a short window, for a keyboard', () => {
    const judge: (room: ViewRoom) => KeyboardState = keyboardJudge();
    expect(judge(room(375, 548, 548))).toBe<KeyboardState>('closed');
    expect(judge(room(375, 548 - KEYBOARD_SHRINK_PX + 1, 548))).toBe<KeyboardState>('closed');
    // A landscape phone with no keyboard is short, not typing.
    expect(keyboardJudge()(room(667, 200, 200))).toBe<KeyboardState>('closed');
  });

  it('is never open without touch (a desktop window dragged short), nor while pinch-zoomed', () => {
    const judge: (room: ViewRoom) => KeyboardState = keyboardJudge();
    judge(room(1280, 800, 800, false));
    expect(judge(room(1280, 300, 800, false))).toBe<KeyboardState>('closed');
    expect(keyboardJudge()({ ...room(375, 250, 548), scale: 2 })).toBe<KeyboardState>('closed');
  });

  it('judges each orientation against its own height', () => {
    const judge: (room: ViewRoom) => KeyboardState = keyboardJudge();
    judge(room(375, 548, 548));
    // Turned on its side with no keyboard: shorter than portrait ever was, and still closed.
    expect(judge(room(667, 325, 325))).toBe<KeyboardState>('closed');
  });
});

class FakeViewport extends EventTarget {
  height: number = SE_PORTRAIT.full;
  width: number = SE_PORTRAIT.width;
  offsetTop: number = 0;
  scale: number = 1;
  set(next: { height?: number; width?: number }): void { Object.assign(this, next); this.dispatchEvent(new Event('resize')); }
}

describe('what tracking says while the keyboard comes and goes', () => {
  const recording = (): ShellBoxSink & { said: KeyboardState[] } => {
    const said: KeyboardState[] = [];
    return { said, publish: (_box: ShellBox | null): void => undefined, say: (state: KeyboardState): void => { said.push(state); } };
  };

  it('says open, tight, and closed again; and closed when it stops', () => {
    const viewport: FakeViewport = new FakeViewport();
    const sink: ShellBoxSink & { said: KeyboardState[]; } = recording();
    const stop: () => void = startKeyboardInsetTracking(viewport as unknown as VisualViewport, sink, { layoutHeight: (): number => SE_PORTRAIT.full, touch: (): boolean => true });
    viewport.set({ height: SE_PORTRAIT.typing });
    viewport.set({ height: 120 });
    viewport.set({ height: SE_PORTRAIT.full });
    expect(sink.said).toEqual(['closed', 'open', 'tight', 'closed']);
    viewport.set({ height: SE_PORTRAIT.typing });
    stop();
    expect(sink.said.at(-1)).toBe('closed');
  });

  it('says nothing twice in a row: a pan while typing does not restyle the page', () => {
    const viewport: FakeViewport = new FakeViewport();
    const sink: ShellBoxSink & { said: KeyboardState[]; } = recording();
    startKeyboardInsetTracking(viewport as unknown as VisualViewport, sink, { layoutHeight: (): number => SE_PORTRAIT.full, touch: (): boolean => true });
    viewport.set({ height: SE_PORTRAIT.typing });
    viewport.dispatchEvent(new Event('scroll'));
    viewport.dispatchEvent(new Event('scroll'));
    expect(sink.said).toEqual(['closed', 'open']);
  });
});

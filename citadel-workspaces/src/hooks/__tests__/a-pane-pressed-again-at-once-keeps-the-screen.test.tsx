/**
 * A browser gives the screen back some time after it is asked (most of a second on a Mac, where
 * leaving full screen is animated). A person who leaves and presses the button again within that
 * time must end full screen: the pane used to ask for the screen while the browser was still
 * giving it back, and when the old exit finished the pane took it for the browser taking the
 * screen away, and dropped out by itself; or it kept its bar and filled only the page.
 *
 * Real: the hook. The screen is the port's in-memory implementation, with what the synchronous
 * one in a-pane-fills-the-screen.test.tsx lacks: an exit that finishes later, when the test says.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { usePaneFullscreen, type PaneFullscreen } from '@/hooks/use-pane-fullscreen';
import type { ScreenPort } from '@/lib/fullscreen/screen-port';

interface SlowScreen extends ScreenPort { readonly asked: string[]; readonly exitFinishes: () => Promise<void>; readonly exiting: () => boolean }

function slowScreen(): SlowScreen {
  let filled: boolean = false;
  let finish: (() => void) | null = null;
  const changes: Set<() => void> = new Set();
  const asked: string[] = [];
  const set = (next: boolean): void => { filled = next; changes.forEach((l: () => void): void => l()); };
  return {
    asked,
    canFill: (): boolean => true,
    isFilled: (): boolean => filled,
    // Granted at once, as a browser grants a request made on a press.
    fill: async (): Promise<void> => { asked.push(finish === null ? 'fill' : 'fill while leaving'); set(true); },
    // The screen is given back later; the event comes before the promise settles, as the Fullscreen API has it.
    unfill: (): Promise<void> => { asked.push('unfill'); return new Promise<void>((done: () => void): void => { finish = (): void => { finish = null; set(false); done(); }; }); },
    onChange: (l: () => void): (() => void) => { changes.add(l); return (): void => { changes.delete(l); }; },
    onEscape: (): (() => void) => (): void => undefined,
    holdEscape: (): void => undefined,
    freeEscape: (): void => undefined,
    escapeIsOurs: (): boolean => true,
    exiting: (): boolean => finish !== null,
    exitFinishes: async (): Promise<void> => { await act(async (): Promise<void> => { finish?.(); await Promise.resolve(); }); },
  };
}

const press = async (what: () => void): Promise<void> => { await act(async (): Promise<void> => { what(); await Promise.resolve(); }); };

describe('a pane whose button is pressed again while the browser is still giving the screen back', () => {
  it('ends full screen, having asked for the screen only once the browser had given it back', async () => {
    const port: SlowScreen = slowScreen();
    const pane: RenderHookResult<PaneFullscreen, unknown> = renderHook((): PaneFullscreen => usePaneFullscreen(port, false));
    await press((): void => pane.result.current.enter());
    expect(port.isFilled()).toBe(true);
    await press((): void => pane.result.current.leave());
    expect(pane.result.current.on).toBe(false);
    expect(port.exiting()).toBe(true);
    await press((): void => pane.result.current.enter());
    expect(pane.result.current.on).toBe(true);
    await port.exitFinishes();
    expect(port.asked).toEqual(['fill', 'unfill', 'fill']);
    expect(pane.result.current.on).toBe(true);
    expect(port.isFilled()).toBe(true);
  });

  it('ends out of full screen when it is left, entered and left again before the first exit finished', async () => {
    const port: SlowScreen = slowScreen();
    const pane: RenderHookResult<PaneFullscreen, unknown> = renderHook((): PaneFullscreen => usePaneFullscreen(port, false));
    await press((): void => pane.result.current.enter());
    await press((): void => pane.result.current.leave());
    await press((): void => pane.result.current.enter());
    await press((): void => pane.result.current.leave());
    await port.exitFinishes();
    await port.exitFinishes();
    expect(pane.result.current.on).toBe(false);
    expect(port.isFilled()).toBe(false);
    expect(port.asked).not.toContain('fill while leaving');
  });

  it('gives the screen back when the pane goes away before the browser had granted it', async () => {
    const port: SlowScreen = slowScreen();
    const pane: RenderHookResult<PaneFullscreen, unknown> = renderHook((): PaneFullscreen => usePaneFullscreen(port, false));
    await press((): void => pane.result.current.enter());
    await press((): void => pane.result.current.leave());
    await press((): void => pane.result.current.enter());
    pane.unmount();
    await port.exitFinishes();
    await port.exitFinishes();
    expect(port.isFilled()).toBe(false);
  });
});

/**
 * The network background in a document: one still frame and no frame loop under reduced motion,
 * a loop under Full that stops while the page is hidden or the layer is off screen, and nothing
 * left behind on unmount.
 *
 * Stubbed, because jsdom has neither: the canvas's 2D context (a recorder of draw calls) and
 * IntersectionObserver (so the test can say when the layer leaves the screen). The component, its
 * hooks and lib/network-background run unmocked; requestAnimationFrame is spied, not replaced.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { applyAppearanceSettings, defaultAppearanceSettings, type AppearanceSettings } from '@/lib/appearance-settings';
import { applyTheme, clearTheme } from '@/lib/theme/apply-theme';
import { defaultTheme } from '@/lib/theme/presets';
import { NetworkBackground } from '../network-background';

const choose = (animations: AppearanceSettings['animations']): void => applyAppearanceSettings({ ...defaultAppearanceSettings, animations });

let intersect: ((entries: IntersectionObserverEntry[]) => void) | null = null;
class TestIntersectionObserver {
  constructor(callback: (entries: IntersectionObserverEntry[]) => void) { intersect = callback; }
  observe(): void {}
  disconnect(): void { intersect = null; }
}

let arcs: number = 0;
const fakeContext = (): Partial<CanvasRenderingContext2D> => ({
  setTransform: (): void => {}, clearRect: (): void => {}, beginPath: (): void => {}, moveTo: (): void => {},
  lineTo: (): void => {}, stroke: (): void => {}, fill: (): void => {}, arc: (): void => { arcs += 1; },
});

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: (): boolean => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('NetworkBackground', () => {
  let raf: ReturnType<typeof vi.spyOn>;
  let caf: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    arcs = 0;
    applyTheme(defaultTheme(), 'dark');
    vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => fakeContext()) as unknown as HTMLCanvasElement['getContext']);
    raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((): number => 41);
    caf = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((): void => {});
    setHidden(false);
  });
  // Unmounted before the theme is cleared: a mounted layer re-reads the tokens when the root's style changes.
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); clearTheme(); choose('full'); });

  it('draws one still frame and starts no loop when motion is off', () => {
    choose('off');
    render(<NetworkBackground density={1} quietColumnPx={0} />);
    expect(arcs).toBeGreaterThan(0);
    expect(raf).not.toHaveBeenCalled();
  });

  it('is hidden from assistive technology and takes no pointer events', () => {
    choose('off');
    const { getByTestId } = render(<NetworkBackground density={1} quietColumnPx={0} />);
    const canvas: HTMLElement = getByTestId('network-background');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(canvas.className).toContain('pointer-events-none');
  });

  it('runs under Full and stops while the page is hidden', () => {
    choose('full');
    render(<NetworkBackground density={1} quietColumnPx={0} />);
    expect(raf).toHaveBeenCalledTimes(1);
    act(() => setHidden(true));
    expect(caf).toHaveBeenCalledWith(41);
    act(() => setHidden(false));
    expect(raf).toHaveBeenCalledTimes(2);
  });

  it('stops while off screen', () => {
    choose('full');
    render(<NetworkBackground density={1} quietColumnPx={0} />);
    act(() => intersect?.([{ isIntersecting: false } as IntersectionObserverEntry]));
    expect(caf).toHaveBeenCalledWith(41);
  });

  it('stops when motion is switched off while mounted', async () => {
    choose('full');
    render(<NetworkBackground density={1} quietColumnPx={0} />);
    await act(async () => { choose('off'); });
    expect(caf).toHaveBeenCalledWith(41);
  });

  it('leaves no frame and no listener behind on unmount', () => {
    choose('full');
    const removed: ReturnType<typeof vi.spyOn> = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<NetworkBackground density={1} quietColumnPx={0} />);
    unmount();
    expect(caf).toHaveBeenCalledWith(41);
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(intersect).toBeNull();
    raf.mockClear();
    setHidden(true); setHidden(false);
    expect(raf).not.toHaveBeenCalled();
  });
});

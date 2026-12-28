/**
 * A missing chunk reloads the window once, and a failed import caused by the page's own departure
 * reloads nothing (#544).
 *
 * The sequence is the one WebKit produced in check:pwa-push and that a probe reproduces in WebKit
 * and Firefox: a reload starts while a dynamic import is loading, `beforeunload` fires, the browser
 * cancels the import, and Vite dispatches `vite:preloadError` for it. The old handler reloaded
 * again there and interrupted the reload under way.
 *
 * Real DOM events on a real EventTarget; the reload and the warning are recorded, being the
 * module's only I/O.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { installChunkRecovery, PRELOAD_ERROR_EVENT } from '../chunk-recovery';

let page: EventTarget;
let reloads: number;
let offers: number;
/** Whether a reload costs nothing now, and what waiting for that comes to. */
let losesNothing: boolean;
let waited: (free: boolean) => void;

beforeEach((): void => {
  page = new EventTarget();
  reloads = 0;
  offers = 0;
  losesNothing = true;
  installChunkRecovery({
    target: page, reload: (): void => { reloads += 1; }, warn: (): void => undefined, losesNothing: (): boolean => losesNothing,
    nothingLeftToLose: (): Promise<boolean> => new Promise<boolean>((resolve): void => { waited = resolve; }), offerReload: (): void => { offers += 1; },
  });
});

/** What Vite's preload helper does: dispatch, then throw unless the event was prevented. */
function importFails(): { prevented: boolean } {
  const event: Event = new Event(PRELOAD_ERROR_EVENT, { cancelable: true });
  page.dispatchEvent(event);
  return { prevented: event.defaultPrevented };
}

const happens = (type: string): void => { page.dispatchEvent(new Event(type)); };

describe('a chunk that went missing', () => {
  it('reloads the window, and stops the rejection reaching the error boundary', () => {
    expect(importFails()).toEqual({ prevented: true });
    expect(reloads).toBe(1);
  });

  it('reloads once however many imports fail, and keeps preventing them while the reload is under way', () => {
    importFails();
    expect(importFails()).toEqual({ prevented: true });
    expect(importFails()).toEqual({ prevented: true });
    expect(reloads).toBe(1);
  });
});

describe('an import cancelled by a departure already under way', () => {
  it('a reload in flight (beforeunload, then the cancelled import) is not reloaded over, nor prevented', () => {
    happens('beforeunload');
    expect(importFails()).toEqual({ prevented: false });
    expect(reloads).toBe(0);
  });

  it('nor once the page is hiding', () => {
    happens('pagehide');
    expect(importFails()).toEqual({ prevented: false });
    expect(reloads).toBe(0);
  });

  it('a user who answered the leave prompt by staying gets the recovery back at their next input', () => {
    happens('beforeunload');
    happens('pointerdown');
    expect(importFails()).toEqual({ prevented: true });
    expect(reloads).toBe(1);
  });

  it('as does a page restored from the back-forward cache', () => {
    happens('pagehide');
    happens('pageshow');
    expect(importFails()).toEqual({ prevented: true });
    expect(reloads).toBe(1);
  });
});

describe('while the page holds something a reload would lose', () => {
  beforeEach((): void => { losesNothing = false; });

  it('the importer sees the real error, and the reload comes once it costs nothing, once', async () => {
    expect(importFails()).toEqual({ prevented: false });
    expect(importFails()).toEqual({ prevented: false });
    expect(reloads).toBe(0);
    waited(true);
    await Promise.resolve();
    expect([reloads, offers]).toEqual([1, 0]);
  });

  it('and where it would still be lost, the person is asked and nothing reloads', async () => {
    importFails();
    waited(false);
    await Promise.resolve();
    expect([reloads, offers]).toEqual([0, 1]);
  });
});

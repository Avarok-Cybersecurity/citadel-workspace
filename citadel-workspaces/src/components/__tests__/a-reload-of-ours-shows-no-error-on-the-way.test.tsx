/**
 * A reload cancels what the page was still loading, and WebKit hands that to the app as a failed
 * import: "Something went wrong" stood between "Loading a newer version" and the newer version.
 * While the app reloads the page, the boundary says that instead; an error it had before stays; and
 * a reload that never comes hides nothing for good.
 *
 * Double: `location.reload`, which jsdom does not have. Time is faked for the hold and the clock.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { reloadPage } from '@/lib/chat/draft-handoff';
import { pageReload, RELOAD_COMES_WITHIN_MS } from '@/lib/page-reload';
import { reloadAfterUpdate } from '@/lib/pwa/reload-after-update';

function Boom(): never {
  throw new Error('Importing a module script failed.');
}
const crash = (): void => { render(<AppErrorBoundary><Boom /></AppErrorBoundary>); };
const heading = (): string | null => screen.getByRole('heading', { level: 1 }).textContent;
const wait = (ms: number): void => { act((): void => { vi.advanceTimersByTime(ms); }); };

beforeEach((): void => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation((): void => undefined);
  vi.stubGlobal('location', { ...window.location, reload: vi.fn() });
});
afterEach((): void => {
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a page the app is reloading', () => {
  it('says a newer version loads when an update ends in the reload', () => {
    reloadAfterUpdate(reloadPage);
    crash();
    expect(heading()).toBe('Loading a newer version');
    expect(screen.queryByTestId('app-crashed')).toBeNull();
  });

  it('says it reloads when no newer version is involved', () => {
    reloadPage();
    crash();
    expect(heading()).toBe('Reloading Citadel');
  });

  it('shows the error once the reload has not come in time, and keeps it on the next press', () => {
    reloadPage();
    crash();
    wait(RELOAD_COMES_WITHIN_MS);
    expect(heading()).toBe('Something went wrong');
    act((): void => { reloadPage(); });
    expect(pageReload.get()).not.toBeNull();
    expect(heading()).toBe('Something went wrong');
  });

  it('keeps showing an error that was there before', () => {
    crash();
    fireEvent.click(screen.getByRole('button', { name: 'Reload workspace' }));
    act((): void => { reloadPage(); });
    expect(heading()).toBe('Something went wrong');
  });
});

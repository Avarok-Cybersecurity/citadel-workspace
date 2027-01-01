/**
 * An address this build does not know may be one a newer build added (/sign-in once, then /s). The
 * not-found page asks at once which build is deployed, says so while it asks, takes a newer one by
 * itself once per address, and otherwise says 404 with a way to reload.
 *
 * Doubles: `fetch`, the site's answer; and the two reloads (into the new build, and of the page), since jsdom has neither a
 * service worker nor a navigation (scripts/check-pwa-new-address.mjs runs both for real).
 * Negative control: taking only a `waiting` notice, as this page did, fails the first and the fourth test.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NotFound from '@/pages/NotFound';
import type * as DraftHandoff from '@/lib/chat/draft-handoff';
import { reloadPage } from '@/lib/chat/draft-handoff';
import type { ReloadOutcome } from '@/lib/pwa/apply-waiting-update';
import { declareRunningEntry } from '@/lib/multi-instance/build-identity';
import { clearDeployNoticeForTests, offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { RELOAD_COMES_WITHIN_MS, sayPageReloads } from '@/lib/page-reload';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { holdReload } from '@/lib/pwa/reload-safety';
import { reloadIntoTheNewBuild } from '@/lib/pwa/watch-tab-staleness';
import { RELOADED_FOR_KEY } from '@/pages/use-newer-build-for-unknown-route';

vi.mock('@/lib/pwa/watch-tab-staleness', () => ({ reloadIntoTheNewBuild: vi.fn() }));
vi.mock('@/lib/chat/draft-handoff', async (real: () => Promise<typeof DraftHandoff>) => ({ ...(await real()), reloadPage: vi.fn() }));
const reload: Mock<() => Promise<ReloadOutcome>> = vi.mocked(reloadIntoTheNewBuild);

const resetUpdateProgress = (): void => tellUpdateProgress({ kind: 'reset' });
const RUNNING: string = '/assets/index-old.js';
const site: Mock<typeof fetch> = vi.fn<typeof fetch>();
const deployed = (entry: string): void => { site.mockImplementation(async () => new Response(JSON.stringify({ entry }))); };

async function show(path: string): Promise<void> {
  await act(async () => { render(<MemoryRouter initialEntries={[path]}><NotFound /></MemoryRouter>); });
}

beforeEach(() => {
  clearDeployNoticeForTests();
  sessionStorage.clear();
  declareRunningEntry(RUNNING, window.location.origin);
  vi.stubGlobal('fetch', site);
  reload.mockResolvedValue('reloading');
  resetUpdateProgress();
});
afterEach(() => { cleanup(); clearDeployNoticeForTests(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe('an address this build does not know', () => {
  it('takes the newer build the site names, with no notice needed', async () => {
    deployed('/assets/index-new.js');
    await show('/s');
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Loading a newer version');
    expect(screen.queryByText('404')).toBeNull();
    expect(sessionStorage.getItem(RELOADED_FOR_KEY)).toBe('/s');
  });

  it.each([['before', 'pending'], ['after', 'under way']])('goes on loading when a deploy notice comes %s its reload is made', async (_when: string, made: string) => {
    if (made === 'pending') reload.mockReturnValue(new Promise<ReloadOutcome>(() => undefined));
    deployed('/assets/index-new.js');
    await show('/s');
    await act(async () => { offerDeployNotice({ reason: 'stale', accept: vi.fn() }); });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Loading a newer version');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('says a newer version is out when the reload was made and never came', async () => {
    vi.useFakeTimers();
    reload.mockImplementation(async (): Promise<ReloadOutcome> => { sayPageReloads({ into: 'newer-build', carriesAll: true }); return 'reloading'; });
    deployed('/assets/index-new.js');
    await show('/s');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Loading a newer version');
    act(() => { vi.advanceTimersByTime(RELOAD_COMES_WITHIN_MS); });
    vi.useRealTimers();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A newer version is out');
    expect(screen.queryByText('404')).toBeNull();
  });

  it('says it is looking, not 404, until the site answers', async () => {
    site.mockReturnValue(new Promise<Response>(() => undefined));
    await show('/s');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Looking for this page');
    expect(screen.queryByText('404')).toBeNull();
  });

  it('is an honest 404 when this build is the deployed one', async () => {
    deployed(RUNNING);
    await show('/nowhere');
    expect(screen.getByRole('heading', { name: '404' })).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reload' })); });
    expect(reloadPage).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });

  it('takes a newer build the person asks for, though this address was already tried', async () => {
    sessionStorage.setItem(RELOADED_FOR_KEY, '/s');
    deployed('/assets/index-new.js');
    await show('/s');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reload' })); });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('takes a build another part of the page already found, whatever it was called', async () => {
    offerDeployNotice({ reason: 'stale', accept: vi.fn<() => void>() });
    await show('/s');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not reload a second time for the same address, nor call it a 404 while the newer build is not loaded', async () => {
    sessionStorage.setItem(RELOADED_FOR_KEY, '/s');
    deployed('/assets/index-new.js');
    await show('/s');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A newer version is out');
    expect(screen.queryByText('404')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('says so when it could not ask, and asks again once back online', async () => {
    site.mockRejectedValue(new TypeError('offline'));
    await show('/s');
    expect(screen.getByRole('heading', { name: '404' })).toBeInTheDocument();
    expect(screen.getByText(/could not check for a newer version/i)).toBeInTheDocument();
    deployed('/assets/index-new.js');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('waits for a call to end, saying so', async () => {
    const release: () => void = holdReload('call');
    deployed('/assets/index-new.js');
    await show('/s');
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText(/once nothing would be lost/i)).toBeInTheDocument();
    await act(async () => { release(); });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('is an honest 404 after its reload, once this build is the deployed one', async () => {
    sessionStorage.setItem(RELOADED_FOR_KEY, '/nowhere');
    deployed(RUNNING);
    await show('/nowhere');
    expect(screen.getByRole('heading', { name: '404' })).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it('says a newer version is out when it could not be loaded, and may be tried again', async () => {
    reload.mockResolvedValue('said-on-banner');
    deployed('/assets/index-new.js');
    await show('/s');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A newer version is out');
    expect(screen.queryByText('404')).toBeNull();
    expect(sessionStorage.getItem(RELOADED_FOR_KEY)).toBeNull();
  });
});

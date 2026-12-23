/**
 * The invitation to volunteer, end to end in the page: after the terms, a member whose agent can
 * forward and who is not volunteering is shown it once; its switch turns on the one Volunteer Mode
 * the agent holds; and it is never shown to that account again, by a reload or another window.
 * Nobody else is asked, and an account that has seen it asks its agent nothing.
 *
 * Doubled only at I/O seams: the agent's socket (fake-volunteer-agent.ts, which runs the real
 * request and response code), IndexedDB (the structured-clone Map double: jsdom has none), and the
 * tab's selection and saved session, which are IndexedDB reads behind useTabIdentity.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';

const h: { records: Map<string, unknown> } = vi.hoisted(() => ({ records: new Map<string, unknown>() }));
vi.mock('@/lib/storage-utils', async () => (await import('@/lib/storage/__tests__/doubles/memory-storage')).memoryStorageUtils(h.records));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  getSelectedUser: async (): Promise<Record<string, unknown>> => ({ selectedUsername: 'alice', selectedCid: 42n, selectedServerAddress: 'bench.work.avarok.net' }),
}));
vi.mock('@/lib/connection', () => ({ connectionManager: { getTabSelectedSession: async (): Promise<null> => null } }));

import { WorkspaceContext, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { featuresStep, phoneStep, termsStep } from '@/lib/first-run-steps';
import { VOLUNTEER_INVITE_COPY } from '@/lib/new-features/volunteer-invite';
import { fakeAgent, lastSet, signedIn, UNCHOSEN, type Asked } from '@/components/settings/__tests__/fake-volunteer-agent';
import { NewFeaturesHost } from '../NewFeaturesHost';
import { FEATURE_ANNOUNCEMENTS } from '../registry';

const OPEN_WORKSPACE: WorkspaceState = { workspace: { id: 'w' }, currentUser: { id: 'u' } } as unknown as WorkspaceState;
const NOW: number = Date.UTC(2026, 11, 21, 9, 30);
const VOLUNTEERING: VolunteerSettings = { ...UNCHOSEN, mode: { ...UNCHOSEN.mode, enabled: true } };

function page(): ReturnType<typeof render> {
  return render(
    <WorkspaceContext.Provider value={{ state: OPEN_WORKSPACE }}>
      <NewFeaturesHost features={FEATURE_ANNOUNCEMENTS} context={{ resolveCid: signedIn }} now={(): number => NOW} />
    </WorkspaceContext.Provider>,
  );
}
const reads = (asked: Asked): number => asked.filter(([v]: [string, Record<string, unknown>]): boolean => v === 'GetVolunteerSettings').length;
const invitation = (): Promise<HTMLElement> => screen.findByRole('dialog', { name: 'What’s new' });

beforeEach(() => {
  h.records.clear();
  act((): void => { termsStep.set('clear'); phoneStep.set('clear'); featuresStep.set('checking'); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the volunteer invitation', () => {
  it('is shown to a member who can volunteer and has not, with Volunteer Mode off', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    page();
    const dialog: HTMLElement = await invitation();
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe(VOLUNTEER_INVITE_COPY.slideName);
    expect(dialog.textContent).toContain('end-to-end encrypted');
    expect(dialog.textContent).toContain('traceroute');
    expect(screen.getByRole('img').getAttribute('alt')).toMatch(/Alice.*Bob.*Charlie/s);
    expect(screen.getByRole('switch', { name: VOLUNTEER_INVITE_COPY.toggle }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('slideshow-primary').textContent).toBe('Finish');
    expect(featuresStep.get()).toBe('showing');
  });

  it('turns on the agent’s one Volunteer Mode from its switch, and keeps the slide', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await invitation();
    fireEvent.click(screen.getByRole('switch', { name: VOLUNTEER_INVITE_COPY.toggle }));
    await waitFor((): void => expect(lastSet(asked)?.mode.enabled).toBe(true));
    expect(lastSet(asked)).toEqual(VOLUNTEERING);
    await waitFor((): void => expect(screen.getByRole('switch', { name: VOLUNTEER_INVITE_COPY.toggle }).getAttribute('aria-checked')).toBe('true'));
    expect(screen.getByTestId('slideshow-slide-name').textContent).toBe(VOLUNTEER_INVITE_COPY.slideName);
    fireEvent.click(screen.getByTestId('slideshow-primary'));
    await waitFor((): void => expect(screen.queryByRole('dialog')).toBeNull());
    expect(featuresStep.get()).toBe('clear');
  });

  it('a refused change goes back to off', async () => {
    fakeAgent({ canVolunteer: true, refuse: true });
    page();
    await invitation();
    fireEvent.click(screen.getByRole('switch', { name: VOLUNTEER_INVITE_COPY.toggle }));
    await waitFor((): void => expect(screen.getByRole('switch', { name: VOLUNTEER_INVITE_COPY.toggle }).getAttribute('aria-checked')).toBe('false'));
  });

  it('is shown once: Skip, then a reload, shows nothing and asks the agent nothing', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    const first: ReturnType<typeof render> = page();
    await invitation();
    expect([...h.records.values()]).toEqual([{ shownAt: NOW }]);
    fireEvent.click(screen.getByTestId('slideshow-skip'));
    await waitFor((): void => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();

    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    act((): void => featuresStep.set('checking'));
    page();
    await waitFor((): void => expect(featuresStep.get()).toBe('clear'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads(asked)).toBe(0);
  });

  it('dismissed with Esc counts as shown', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    const first: ReturnType<typeof render> = page();
    const dialog: HTMLElement = await invitation();
    // Esc is heard once the dialog has taken focus: its listener is attached in the same effects as
    // its focus trap. The dialog opens from a promise outside act, so those effects run after the
    // commit that put it in the DOM, which is all findByRole waits for; Esc sent in between was lost
    // (Unit Tests on 9ca0a59bd). A person cannot press a key into a dialog that has not taken focus.
    await waitFor((): void => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor((): void => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();
    page();
    await waitFor((): void => expect(featuresStep.get()).toBe('clear'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('two windows at once: only one shows it', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    page();
    page();
    await waitFor((): void => expect(screen.getAllByRole('dialog')).toHaveLength(1));
  });

  it('is not shown to a member already volunteering, nor where the agent cannot forward; and is kept for later', async () => {
    for (const agent of [{ canVolunteer: true, refuse: false, holds: VOLUNTEERING }, { canVolunteer: false, refuse: false }]) {
      const asked: Asked = fakeAgent(agent);
      act((): void => featuresStep.set('checking'));
      const shown: ReturnType<typeof render> = page();
      await waitFor((): void => expect(featuresStep.get()).toBe('clear'));
      expect(reads(asked)).toBe(1);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(h.records.size).toBe(0);
      shown.unmount();
    }
  });

  it('waits for the terms, and asks the agent nothing before', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    act((): void => termsStep.set('showing'));
    page();
    await act(async (): Promise<void> => { await new Promise((r: (v: unknown) => void): void => { setTimeout(r, 20); }); });
    expect(reads(asked)).toBe(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    act((): void => termsStep.set('clear'));
    await invitation();
  });

  it('shows nothing, and clears the step, when the shown record cannot be read', async () => {
    const storage: typeof import('@/lib/storage-utils') = await import('@/lib/storage-utils');
    vi.spyOn(storage, 'dbGet').mockRejectedValue(new Error('IndexedDB blocked'));
    const errors: MockInstance = vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await waitFor((): void => expect(featuresStep.get()).toBe('clear'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads(asked)).toBe(0);
    expect(errors).toHaveBeenCalled();
  });
});

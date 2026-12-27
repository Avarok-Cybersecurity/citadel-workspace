/**
 * The notice a page shows when the installed agent's changes stop being copied back into this
 * browser, read from a real mirror status fed the library's mirror results and the window's real
 * update stores. An update in flight is said as an update, at once, in the owner's words; a
 * failure with no update behind it is never said that way, and is said plainly only once it lasts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HandoverRefusedError, type MirrorResult, type WriterLease } from 'citadel-internal-service-wasm-client';
import { createMirrorStatus, type MirrorStatusSource } from '@/lib/mobile-onboarding/mirror-status';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { restartPhase } from '@/lib/agent-update/restart-phase';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { agentSide } from '@/lib/update/agent-side';
import { NO_AGENT_SIDE } from '@/lib/update/update-surface';
import { UPDATE_LANDING_COPY } from '@/lib/mobile-onboarding/mirror-notice';
import { Toaster, toast } from 'sonner';
import { MIRROR_NOTICE_GRACE_MS, MirrorStatusNotice, UPDATE_LANDING_FOR_MS } from '../MirrorStatusNotice';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 40_000n };
const LANDED: MirrorResult = { lease: LEASE, leftOut: [], notProved: [], holds: null, keptOwn: [], unsentApart: [] };
const UPDATE: string = "A live update is about to land; your work won't be interrupted. Speed ahead!";
const PLAIN: string = 'Changes made through the Citadel Agent are not being copied to this browser right now. Citadel keeps trying.';

/**
 * The notice is a toast: Sonner draws a new one on its next tick and keeps a dismissed one in the
 * page while it leaves (`data-removed`). What is on screen is the one that is not leaving.
 */
const notice = (): HTMLElement | null => {
  act((): void => { vi.advanceTimersByTime(0); });
  return screen.queryAllByTestId('agent-not-copying').find((el: HTMLElement): boolean => el.closest('[data-removed="true"]') === null) ?? null;
};
const fail = (status: MirrorStatusSource, why: string): void => act((): void => status.report({ error: new Error(why) }));
const wait = (ms: number): void => act((): void => { vi.advanceTimersByTime(ms); });

function mounted(): MirrorStatusSource {
  const status: MirrorStatusSource = createMirrorStatus();
  render(<><MirrorStatusNotice status={status} /><Toaster /></>);
  return status;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  restartPhase.set({ kind: 'idle' });
  agentSide.set(NO_AGENT_SIDE);
  tellUpdateProgress({ kind: 'reset' });
});
afterEach(() => { act((): void => { toast.dismiss(); vi.advanceTimersByTime(1_000); }); vi.useRealTimers(); });

describe('copying the installed agent back into this browser', () => {
  it('the copy is the owner\'s, to the letter', () => {
    expect(UPDATE_LANDING_COPY).toBe(UPDATE);
    expect(AGENT_SETUP_COPY.notCopying.notice).toBe(PLAIN);
  });

  it('failing because the page and the agent are a release apart, says an update is landing, at once', () => {
    const status: MirrorStatusSource = mounted();
    act((): void => agentSide.set({ ...NO_AGENT_SIDE, compat: 'out-of-step', mismatchSince: Date.now() }));
    fail(status, 'expected AccountRecordsExported, got DecodeError');
    expect(notice()?.textContent).toContain(UPDATE);
    expect(notice()?.textContent).not.toContain(PLAIN);
  });

  it('still failing after an update would have landed, stops saying one is landing and says so plainly', () => {
    const status: MirrorStatusSource = mounted();
    act((): void => restartPhase.set({ kind: 'restarting', target: '0.15.33', from: '0.15.32', deadlineAt: Date.now() + 10 * UPDATE_LANDING_FOR_MS }));
    fail(status, 'refused');
    wait(UPDATE_LANDING_FOR_MS - 1);
    expect(notice()?.textContent).toContain(UPDATE);
    wait(1);
    expect(notice()?.textContent).toContain(PLAIN);
    expect(notice()?.textContent).not.toContain(UPDATE);
  });

  it('refused because this page is too old, asks for a reload', () => {
    const status: MirrorStatusSource = mounted();
    act((): void => status.report({ error: new HandoverRefusedError('NotAPage', 'reload it', 'PageOutdated') }));
    wait(MIRROR_NOTICE_GRACE_MS);
    expect(notice()?.textContent).toContain('Reload the page.');
    expect(notice()?.textContent).not.toContain('keeps trying');
  });

  it('failing while the agent is being replaced, or the update\'s press runs, says the same', () => {
    const status: MirrorStatusSource = mounted();
    act((): void => restartPhase.set({ kind: 'restarting', target: '0.15.33', from: '0.15.32', deadlineAt: Date.now() + 120_000 }));
    fail(status, 'the socket closed');
    expect(notice()?.textContent).toContain(UPDATE);
    act((): void => restartPhase.set({ kind: 'idle' }));
    expect(notice()).toBeNull();
  });

  // One notice at a time: once the update banner shows (a press running, a lasting mismatch), it
  // says the update with its own button, and this says nothing beside it.
  it('says nothing while the update banner is showing', () => {
    const status: MirrorStatusSource = mounted();
    fail(status, 'the socket closed');
    act((): void => tellUpdateProgress({ kind: 'pressed' }));
    wait(UPDATE_LANDING_FOR_MS);
    expect(notice()).toBeNull();
    act((): void => tellUpdateProgress({ kind: 'reset' }));
    expect(notice()).not.toBeNull();
    act((): void => agentSide.set({ ...NO_AGENT_SIDE, compat: 'out-of-step', mismatchSince: Date.now() - UPDATE_LANDING_FOR_MS }));
    expect(notice()).toBeNull();
  });

  it('failing with no update behind it, never says an update is landing: nothing at first, then the plain notice', () => {
    const status: MirrorStatusSource = mounted();
    fail(status, 'the browser\'s store could not be written');
    expect(notice()).toBeNull();
    wait(MIRROR_NOTICE_GRACE_MS - 1);
    fail(status, 'still');
    expect(notice()).toBeNull();
    wait(1);
    expect(notice()?.textContent).toContain(PLAIN);
    expect(notice()?.textContent).not.toContain(UPDATE);
    expect(notice()).toHaveAttribute('data-reason', 'not-copying');
  });

  it('says nothing once a mirror lands or mirroring stops, and starts its grace anew after that', () => {
    const status: MirrorStatusSource = mounted();
    fail(status, 'down');
    wait(MIRROR_NOTICE_GRACE_MS);
    expect(notice()).not.toBeNull();
    act((): void => status.report(LANDED));
    expect(notice()).toBeNull();
    fail(status, 'down again');
    expect(notice()).toBeNull();
    act((): void => status.stopped());
    wait(MIRROR_NOTICE_GRACE_MS);
    expect(notice()).toBeNull();
  });

  it('can be hidden, and comes back after copying recovers and fails again', () => {
    const status: MirrorStatusSource = mounted();
    fail(status, 'down');
    wait(MIRROR_NOTICE_GRACE_MS);
    expect(notice()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: AGENT_SETUP_COPY.notCopying.dismissLabel }));
    expect(notice()).toBeNull();
    fail(status, 'still down');
    expect(notice()).toBeNull();
    act((): void => { status.report(LANDED); status.report({ error: new Error('down again') }); });
    wait(MIRROR_NOTICE_GRACE_MS);
    expect(notice()).not.toBeNull();
  });
});

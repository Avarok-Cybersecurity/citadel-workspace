/**
 * "Allow access to Citadel Agent" (owner-approved 2026-12-14) leaves once access is granted, and
 * each of the four ways the page learns of it is enough on its own: the permission's `change`
 * event, the press's own dial answering, a re-query on focus, and the re-query every second while
 * the page waits on Chrome. Chrome has been seen to grant without firing `change`.
 *
 * Mocked: the browser's Permissions API, which jsdom lacks (a stand-in whose state can change with
 * or without a `change` event, as Chrome's does), and the dial (ask-the-installed-agent.ts), which
 * opens a socket to the installed agent. The card's block, the pill that watches the permission,
 * the hooks and the stores are real.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { AgentConnectionPill } from '../AgentConnectionPill';
import { AllowAccess } from '../AllowAccess';
import { agentLossNotice } from '@/lib/reconnect/agent-restart';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { promptPillDismissed } from '@/lib/connection-states/pill-requests';
import { ASK_GRANTED_HOLD_MS, ASK_REQUERY_MS, ASK_START, ASK_WAIT_CAP_MS, loopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import type { LoopbackProbe } from '@/lib/mobile-onboarding/transport-choice';

const dial: { answer: LoopbackProbe } = vi.hoisted((): { answer: LoopbackProbe } => ({ answer: 'silent' }));
vi.mock('../ask-the-installed-agent', () => ({ askTheInstalledAgent: async (): Promise<LoopbackProbe> => dial.answer }));

interface Chrome { navigator: Navigator; status: PermissionStatus & EventTarget; set(state: PermissionState, announce: boolean): void }

/** Chrome 153's `loopback-network`, one status object whose state may change with or without `change`. */
function chrome(initial: PermissionState): Chrome {
  const status: PermissionStatus & EventTarget = Object.assign(new EventTarget(), { state: initial }) as unknown as PermissionStatus & EventTarget;
  return {
    status,
    navigator: {
      platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0,
      permissions: { query: async (): Promise<PermissionStatus> => status },
    } as unknown as Navigator,
    set(state: PermissionState, announce: boolean): void {
      (status as { state: PermissionState }).state = state;
      if (announce) status.dispatchEvent(new Event('change'));
    },
  };
}

const HOSTED: string = 'acme.avarok.net';
const block = (): HTMLElement | null => screen.queryByTestId('allow-access');
const flush = async (ms: number = 0): Promise<void> => { await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); }); };

function drawCard(c: Chrome): void {
  render(<><AgentConnectionPill navigatorRef={c.navigator} pageHost={HOSTED} /><AllowAccess computer waiting={false} /></>);
}

/** Granted: "Access allowed" for the hold, then gone. */
async function expectItLeaves(): Promise<void> {
  await flush();
  expect(block()?.getAttribute('data-ask')).toBe('granted');
  await flush(ASK_GRANTED_HOLD_MS);
  expect(block()).toBeNull();
}

describe('Allow access to Citadel Agent', () => {
  // The block is a lazy chunk off the first visit's path; loaded once here, as the page loads it on first need.
  beforeAll(async () => { await import('../AllowAccessBlock'); });
  beforeEach(() => {
    vi.useFakeTimers();
    act(() => { eventEmitter.emit('service-health', { isHealthy: true, lastCheck: Date.now() }); });
    agentLossNotice.set({ kind: 'none' });
    agentMode.set('worker');
    installedAgentRecovery.set('none');
    promptPillDismissed.set(false);
    loopbackAsk.set(ASK_START);
    dial.answer = 'silent';
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is the card’s first action while Chrome has still to ask, and says Chrome asks next', async () => {
    drawCard(chrome('prompt'));
    await flush();
    expect(block()?.getAttribute('data-ask')).toBe('idle');
    expect(screen.getByTestId('allow-access-button')).toHaveTextContent('Allow access to Citadel Agent');
    expect(block()).toHaveTextContent('Chrome will ask you next');
    // The card holds it: the pill leaves it there rather than say it twice.
    expect(screen.queryByTestId('agent-prompt-pill')).toBeNull();
  });

  it('pressed, it waits on Chrome', async () => {
    drawCard(chrome('prompt'));
    await flush();
    fireEvent.click(screen.getByTestId('allow-access-button'));
    await flush();
    expect(block()?.getAttribute('data-ask')).toBe('waiting');
    expect(block()).toHaveTextContent('Waiting for Chrome…');
  });

  it('leaves on the permission’s change event alone', async () => {
    const c: Chrome = chrome('prompt');
    drawCard(c);
    await flush();
    act(() => c.set('granted', true));
    await expectItLeaves();
  });

  it('leaves on the press’s own dial answering alone, with the permission still reading prompt', async () => {
    dial.answer = 'answers';
    drawCard(chrome('prompt'));
    await flush();
    fireEvent.click(screen.getByTestId('allow-access-button'));
    await expectItLeaves();
  });

  it('leaves on a re-query when the page regains focus alone, with no change event', async () => {
    const c: Chrome = chrome('prompt');
    drawCard(c);
    await flush();
    c.set('granted', false);
    await flush(ASK_WAIT_CAP_MS);
    expect(block()?.getAttribute('data-ask')).toBe('idle');
    act(() => { window.dispatchEvent(new Event('focus')); });
    await expectItLeaves();
  });

  it('leaves on the re-query every second while it waits alone, with no change event and no focus', async () => {
    const c: Chrome = chrome('prompt');
    drawCard(c);
    await flush();
    fireEvent.click(screen.getByTestId('allow-access-button'));
    await flush();
    c.set('granted', false);
    await flush(ASK_REQUERY_MS);
    await expectItLeaves();
  });

  it('stops waiting after the cap, and asks again', async () => {
    drawCard(chrome('prompt'));
    await flush();
    fireEvent.click(screen.getByTestId('allow-access-button'));
    await flush(ASK_WAIT_CAP_MS - 1);
    expect(block()?.getAttribute('data-ask')).toBe('waiting');
    await flush(1);
    expect(block()?.getAttribute('data-ask')).toBe('idle');
  });

  it('refused, it says how to allow it in Chrome and offers a reload', async () => {
    const c: Chrome = chrome('prompt');
    drawCard(c);
    await flush();
    act(() => c.set('denied', true));
    await flush();
    expect(block()?.getAttribute('data-ask')).toBe('denied');
    expect(block()).toHaveTextContent('Chrome blocked Citadel Agent');
    expect(block()).toHaveTextContent('Site settings');
    expect(screen.getByTestId('allow-access-reload')).toHaveTextContent('Reload');
  });

  it('is never drawn where access was granted before the page loaded', async () => {
    drawCard(chrome('granted'));
    await flush(ASK_GRANTED_HOLD_MS);
    expect(block()).toBeNull();
  });

  it('is not drawn on a phone, which never sees the permission', async () => {
    render(<><AgentConnectionPill navigatorRef={chrome('prompt').navigator} pageHost={HOSTED} /><AllowAccess computer={false} waiting={false} /></>);
    await flush();
    expect(block()).toBeNull();
  });

  // The page decides to run its own agent after the card has stopped waiting; drawn only then, the
  // block moved the whole card down by its height (CLS 0.13 at 390, measured by check:signed-out-geometry).
  it('holds its place while the card waits, and the block takes it when it comes', async () => {
    agentMode.set('undecided');
    const c: Chrome = chrome('prompt');
    render(<><AgentConnectionPill navigatorRef={c.navigator} pageHost={HOSTED} /><AllowAccess computer waiting /></>);
    await flush();
    expect(screen.getByTestId('allow-access-shape')).toHaveAttribute('aria-hidden', 'true');
    expect(block()).toBeNull();
    act(() => { agentMode.set('worker'); });
    await flush();
    expect(block()?.getAttribute('data-ask')).toBe('idle');
    expect(screen.queryByTestId('allow-access-shape')).toBeNull();
  });

  it('NEGATIVE CONTROL: holds no place where access was granted, nor once the card has stopped waiting', async () => {
    agentMode.set('undecided');
    const granted: Chrome = chrome('granted');
    const { unmount } = render(<><AgentConnectionPill navigatorRef={granted.navigator} pageHost={HOSTED} /><AllowAccess computer waiting /></>);
    await flush(ASK_GRANTED_HOLD_MS);
    expect(screen.queryByTestId('allow-access-shape')).toBeNull();
    unmount();
    render(<><AgentConnectionPill navigatorRef={chrome('prompt').navigator} pageHost={HOSTED} /><AllowAccess computer waiting={false} /></>);
    await flush();
    expect(screen.queryByTestId('allow-access-shape')).toBeNull();
  });
});

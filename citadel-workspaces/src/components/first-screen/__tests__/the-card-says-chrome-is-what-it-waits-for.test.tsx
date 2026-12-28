/**
 * A browser that had worked with the installed agent, and whose local-network permission is gone:
 * nothing is dialled until Chrome allows it, so the card must not say it is connecting, before or
 * after the agent grace, and the error must name Chrome rather than the menu bar.
 * Real: FirstScreen, the ask store, the recovery store and the error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { AGENT_PILL_DELAY_MS } from '@/lib/reconnect/agent-restart';
import { AGENT_GRACE_MS } from '@/lib/reconnect/agent-grace';
import { NOT_REACHABLE_SENTENCE } from '@/lib/connection-states/agent-pill';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { ASK_START, loopbackAsk, tellLoopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import { installedAgentRecovery, InstalledAgentUnreachableError, recoveryNeeded } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { CARD_ASKED_LINE, CARD_WAIT_LINE } from '../SignInSilhouette';
import { accountsOf, drawFirstScreen, handlers } from './first-screen-fixture';

const line = (): string | null => screen.queryByTestId('first-screen-wait-line')?.textContent ?? null;
const pass = (ms: number): void => act((): void => { vi.advanceTimersByTime(ms); });

beforeEach((): void => { vi.useFakeTimers(); });
afterEach((): void => {
  cleanup();
  vi.useRealTimers();
  loopbackAsk.set(ASK_START);
  installedAgentRecovery.set('none');
});

describe('the card while Chrome has still to allow access', () => {
  it('says so, and never that it is connecting', () => {
    recoveryNeeded(new InstalledAgentUnreachableError('permission-not-asked'));
    drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_PILL_DELAY_MS);
    expect(line()).toBe(CARD_ASKED_LINE);
    expect(document.querySelector('[data-sign-in-mask="connecting"]')).toBeNull();
    pass(AGENT_GRACE_MS);
    expect(line()).toBe(CARD_ASKED_LINE);
  });

  it('says so when Chrome refused, too', () => {
    recoveryNeeded(new InstalledAgentUnreachableError('blocked-by-browser'));
    tellLoopbackAsk({ kind: 'read', access: 'denied' });
    drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_PILL_DELAY_MS);
    expect(line()).toBe(CARD_ASKED_LINE);
  });

  it('goes back to connecting once access is allowed, and for an agent that is silent', () => {
    recoveryNeeded(new InstalledAgentUnreachableError('permission-not-asked'));
    drawFirstScreen(accountsOf([], false), handlers());
    act((): void => tellLoopbackAsk({ kind: 'read', access: 'granted' }));
    pass(AGENT_PILL_DELAY_MS);
    expect(line()).toBe(CARD_WAIT_LINE.computer);
    cleanup();
    loopbackAsk.set(ASK_START);
    recoveryNeeded(new InstalledAgentUnreachableError('silent'));
    drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_PILL_DELAY_MS);
    expect(line()).toBe(CARD_WAIT_LINE.computer);
  });
});

describe('the error', () => {
  it('names what stands in the way', () => {
    const said = (probe: ConstructorParameters<typeof InstalledAgentUnreachableError>[0]): string => new InstalledAgentUnreachableError(probe).message;
    expect(said('permission-not-asked')).toContain(AGENT_SETUP_COPY.loopback.promptBody);
    expect(said('blocked-by-browser')).toContain(AGENT_SETUP_COPY.loopback.deniedBody);
    expect(said('silent')).toContain(NOT_REACHABLE_SENTENCE);
    for (const asked of ['permission-not-asked', 'blocked-by-browser'] as const) expect(said(asked)).not.toContain(NOT_REACHABLE_SENTENCE);
    expect(said('permission-not-asked')).not.toContain(AGENT_SETUP_COPY.recoverAgent.title);
  });
});

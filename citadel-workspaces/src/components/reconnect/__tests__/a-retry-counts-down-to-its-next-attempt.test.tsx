/**
 * The agent's numbered retries reach the connection strip: which attempt failed and a countdown
 * to the next, announced once per attempt through a polite live region (never per tick), and
 * gone once the agent says how the attempts ended.
 *
 * Fed the wire shape the agent sends (agent kernel/responses/link_heal_tests.rs pins it), so a
 * renamed field on either side turns this red.
 *
 * Control: make `retryCopy` ignore `nextAt`, and the countdown assertions fail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { RetryStatus } from '../RetryStatus';
import { applyRetryNotice, NO_RETRIES, readRetryNotice, shownRetry, type RetryNotice, type RetryState, type ShownRetryProgress } from '@/lib/reconnect/retry-progress';

const CID: bigint = 41n;
const T0: number = 1_700_000_000_000;

/** A SupervisorNotification as the WASM client hands it over: u64 as BigInt, None as undefined. */
function wire(state: string, attempt: number, nextRetryMs: number | undefined, retrying: string = 'ServerLink'): unknown {
  return { SupervisorNotification: { cid: CID, peer_cid: undefined, state, request_id: undefined, retrying, attempt, reason: 'Unreachable', next_retry_ms: nextRetryMs } };
}

function apply(state: RetryState, message: unknown): RetryState {
  const notice: RetryNotice | null = readRetryNotice(message);
  if (notice === null) throw new Error('not read as a retry');
  return applyRetryNotice(state, notice, Date.now());
}

function shown(state: RetryState): ShownRetryProgress {
  const progress: ShownRetryProgress | null = shownRetry(state);
  if (progress === null) throw new Error('nothing shown');
  return progress;
}

const text = (): string => screen.getByTestId('retry-status-text').textContent ?? '';
const announced = (): string => screen.getByRole('status').textContent ?? '';

describe('a retry the agent reports', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('counts down to the next attempt and announces each attempt once', () => {
    let state: RetryState = apply(NO_RETRIES, wire('Degraded', 3, 8000));
    const { rerender } = render(<RetryStatus progress={shown(state)} />);
    expect(text()).toBe('Reconnecting (attempt 3, next try in 8s)');
    expect(announced()).toBe('Reconnecting, attempt 3.');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(text()).toBe('Reconnecting (attempt 3, next try in 5s)');
    expect(announced(), 'a tick is not announced').toBe('Reconnecting, attempt 3.');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(text()).toBe('Reconnecting (attempt 3, trying again now)');

    state = apply(state, wire('Degraded', 4, 16_000));
    rerender(<RetryStatus progress={shown(state)} />);
    expect(text()).toBe('Reconnecting (attempt 4, next try in 16s)');
    expect(announced()).toBe('Reconnecting, attempt 4.');
  });

  it('hides the ticking text from screen readers and keeps one polite live region', () => {
    render(<RetryStatus progress={shown(apply(NO_RETRIES, wire('Degraded', 1, 2000)))} />);
    expect(screen.getByTestId('retry-status-text').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
  });

  it('shows a long wait in minutes and a last attempt with no countdown', () => {
    const { rerender } = render(<RetryStatus progress={shown(apply(NO_RETRIES, wire('Degraded', 2, 125_000)))} />);
    expect(text()).toBe('Reconnecting (attempt 2, next try in 2m 5s)');
    rerender(<RetryStatus progress={shown(apply(NO_RETRIES, wire('Degraded', 6, undefined)))} />);
    expect(text()).toBe('Reconnecting (attempt 6)');
  });

  it('is cleared by how the attempts ended, and never shows the network watch, which nobody can act on', () => {
    let state: RetryState = apply(NO_RETRIES, wire('Degraded', 8, 48_000, 'NetworkWatch'));
    expect(state.NetworkWatch?.attempt, 'kept, for the link state').toBe(8);
    expect(shownRetry(state), 'the phone banner "Network changes may be noticed late (attempt 8, next check in 48s)"').toBeNull();
    state = apply(state, wire('Degraded', 2, 4000, 'ServerSignIn'));
    expect(shown(state).target).toBe('ServerSignIn');
    state = apply(state, wire('Healed', 3, undefined, 'ServerSignIn'));
    expect(shownRetry(state)).toBeNull();
    for (const ending of ['Healed', 'GaveUp', 'SigningInAgain']) {
      expect(shownRetry(apply(apply(NO_RETRIES, wire('Degraded', 1, 1000)), wire(ending, 2, undefined)))).toBeNull();
    }
  });

  it('leaves a peer’s direct-route retries and plain states to the chat', () => {
    expect(readRetryNotice(wire('Degraded', 1, 5000, 'DirectRoute'))).toBeNull();
    expect(readRetryNotice({ SupervisorNotification: { cid: CID, peer_cid: undefined, state: 'Healing', request_id: undefined } })).toBeNull();
  });
});

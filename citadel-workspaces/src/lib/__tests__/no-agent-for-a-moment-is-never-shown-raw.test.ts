/**
 * "Something went wrong: Leader failed to send request: Not reconnecting to the Citadel agent yet:
 * the last connection did not hold. Next attempt in 16s." was a sign-in error on work.avarok.net
 * (2026-12-22), with the desktop agent quit. The page's words for its own connection are not the
 * person's (agent-connection-error-text.ts); and a request made between reconnect attempts waits
 * for the next one rather than failing on the spacing (reconnect-backoff.ts openOnceTheWindowCloses).
 */
import { describe, expect, it } from 'vitest';
import { getUserFriendlyErrorMessage } from '../error-messages';
import { AGENT_UNREACHABLE_TEXT, STILL_CONNECTING_TEXT, isNoAgentConnected } from '../agent-connection-error-text';
import { openOnceTheWindowCloses, ReconnectDeferredError } from '../websocket/reconnect-backoff';
import { showsInBrowserNotice } from '../mobile-onboarding/in-browser-notice';

const reported: string = 'Leader failed to send request: Not reconnecting to the Citadel agent yet: the last connection did not hold. Next attempt in 16s.';

describe('an error that only says no agent was connected', () => {
  it('reads as still connecting, from a follower tab or the leader, never as the raw text', () => {
    expect(getUserFriendlyErrorMessage(new Error(reported))).toBe(STILL_CONNECTING_TEXT);
    expect(getUserFriendlyErrorMessage(new ReconnectDeferredError(6_000))).toBe(STILL_CONNECTING_TEXT);
    expect(getUserFriendlyErrorMessage(new Error('Leader failed to send request: WebSocket client not available (leader without client)'))).toBe(STILL_CONNECTING_TEXT);
    expect(getUserFriendlyErrorMessage(new Error('Leader failed to send request: The leader never acknowledged this request'))).toBe(STILL_CONNECTING_TEXT);
  });

  it('keeps the agent-unreachable sentence for a socket that failed', () => {
    expect(getUserFriendlyErrorMessage(new Error('WebSocket connection failed'))).toBe(AGENT_UNREACHABLE_TEXT);
    expect(getUserFriendlyErrorMessage(new Error(`Leader failed to send request: Failed to initialize WASM client`))).toBe(AGENT_UNREACHABLE_TEXT);
  });

  it('is told apart from a failure the person must hear about', () => {
    expect(isNoAgentConnected(new Error(reported))).toBe(true);
    expect(isNoAgentConnected(new Error('Leader failed to send request: Invalid password'))).toBe(false);
    expect(getUserFriendlyErrorMessage(new Error('Leader failed to send request: Invalid password'))).not.toBe(STILL_CONNECTING_TEXT);
  });
});

describe('a request made between reconnect attempts', () => {
  it('waits out the window once and is sent on the next attempt', async () => {
    const slept: number[] = [];
    let attempts: number = 0;
    await openOnceTheWindowCloses(async (): Promise<void> => { attempts += 1; if (attempts === 1) throw new ReconnectDeferredError(4_000); }, async (ms: number): Promise<void> => { slept.push(ms); });
    expect({ attempts, slept }).toEqual({ attempts: 2, slept: [4_000] });
  });

  it('is refused when the window opened again meanwhile, and not held for ever', async () => {
    let attempts: number = 0;
    const open = async (): Promise<void> => { attempts += 1; throw new ReconnectDeferredError(1_000); };
    await expect(openOnceTheWindowCloses(open, async (): Promise<void> => undefined)).rejects.toThrow(ReconnectDeferredError);
    expect(attempts).toBe(2);
  });

  it('fails at once on any other error: only the spacing is waited out', async () => {
    let slept: boolean = false;
    await expect(openOnceTheWindowCloses(async (): Promise<void> => { throw new Error('the agent refused'); }, async (): Promise<void> => { slept = true; })).rejects.toThrow('the agent refused');
    expect(slept).toBe(false);
  });
});

describe('"You\'re using Citadel in this browser"', () => {
  const base = { computer: true, mode: 'worker', installedKnownHere: true, refused: false, hidden: false } as const;
  it('shows on a computer running Citadel itself where a desktop agent answered before', () => {
    expect(showsInBrowserNotice(base)).toBe(true);
  });
  it('does not show on the desktop agent, on a phone, to someone who never had one, or once hidden', () => {
    expect(showsInBrowserNotice({ ...base, mode: 'loopback' })).toBe(false);
    expect(showsInBrowserNotice({ ...base, mode: 'undecided' })).toBe(false);
    expect(showsInBrowserNotice({ ...base, computer: false })).toBe(false);
    expect(showsInBrowserNotice({ ...base, installedKnownHere: false })).toBe(false);
    expect(showsInBrowserNotice({ ...base, hidden: true })).toBe(false);
  });
});

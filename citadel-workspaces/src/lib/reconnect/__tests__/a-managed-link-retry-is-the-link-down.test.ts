/**
 * Under managed links the agent reports a server outage only as numbered retries of the link
 * (`ServerLink`) or of the sign-in (`ServerSignIn`), never as `ServerConnectionLost`. A reader
 * of the re-dial alone kept the link up through the whole outage: a document went on saying
 * "Saving…" under a strip that said "Reconnecting".
 */
import { describe, expect, it } from 'vitest';
import type { LinkState } from '@/lib/host-ports/link-state';
import { NO_RETRIES, retryProgress } from '../retry-progress';
import { followServerLink, serverLinkState, shownServerLink, subscribeServerLink } from '../server-link';

const OWN: bigint = 18_170_202_856_123_884_154n;
const OTHER: bigint = 1_281_805_798_482_117_626n;

/** A SupervisorNotification as the WASM client hands it over: u64 as BigInt, None as undefined. */
function retry(cid: bigint, retrying: string, state: string): unknown {
  return { SupervisorNotification: { cid, peer_cid: undefined, state, request_id: undefined, retrying, attempt: 4, reason: 'Unreachable', next_retry_ms: 12_000 } };
}

function follow(): { heard: LinkState[]; feed: (message: unknown) => void } {
  const heard: LinkState[] = [];
  const feed: (message: unknown) => void = followServerLink(OWN, { redialing: false, retries: NO_RETRIES }, () => 0, (s: LinkState): void => { heard.push(s); });
  return { heard, feed };
}

describe('the server link of a session under managed links', () => {
  it('is down while its link or its sign-in is retried, and up when the retries end', () => {
    const { heard, feed } = follow();
    feed(retry(OWN, 'ServerLink', 'Degraded'));
    feed(retry(OWN, 'ServerSignIn', 'Degraded'));
    feed(retry(OWN, 'ServerLink', 'Healed'));
    expect(heard).toEqual(['down']);
    feed(retry(OWN, 'ServerSignIn', 'Healed'));
    expect(heard).toEqual(['down', 'up']);
  });

  it('is not down for the network watch, nor for another session\'s retries', () => {
    const { heard, feed } = follow();
    feed(retry(OWN, 'NetworkWatch', 'Degraded'));
    feed(retry(OTHER, 'ServerLink', 'Degraded'));
    expect(heard).toEqual([]);
  });

  it('still follows the announced re-dial', () => {
    const { heard, feed } = follow();
    feed({ ServerConnectionLost: { cid: OWN, reconnecting: true, request_id: null } });
    feed({ ServerReconnected: { cid: OWN, request_id: null } });
    expect(heard).toEqual(['down', 'up']);
  });

  it('reads a retry already shown as down', () => {
    expect(serverLinkState(false, { ...NO_RETRIES, ServerLink: { target: 'ServerLink', attempt: 2, nextAt: null } })).toBe('down');
    expect(serverLinkState(false, { ...NO_RETRIES, NetworkWatch: { target: 'NetworkWatch', attempt: 2, nextAt: null } })).toBe('up');
    expect(serverLinkState(true, NO_RETRIES)).toBe('down');
  });
});

describe('the link the tab shows', () => {
  it('changes, and is heard, when a retry of the link is shown and ends', () => {
    let heard: number = 0;
    const stop: () => void = subscribeServerLink((): void => { heard++; });
    retryProgress.set({ ...NO_RETRIES, ServerSignIn: { target: 'ServerSignIn', attempt: 1, nextAt: null } });
    expect(shownServerLink()).toBe('down');
    retryProgress.set(NO_RETRIES);
    expect(shownServerLink()).toBe('up');
    stop();
    expect(heard).toBe(2);
  });
});

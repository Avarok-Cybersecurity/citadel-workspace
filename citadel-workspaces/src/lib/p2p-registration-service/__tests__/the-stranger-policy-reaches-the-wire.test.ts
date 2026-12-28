/**
 * The policy's unit tests inject every effect; this runs the production wiring
 * (`handleIncomingRegistrationWithCid`) against the real settings module, the
 * real pending-request store and the real decline sender.
 *
 * One mock: `websocketService`, the process boundary to the local agent. It
 * records what would go on the wire and answers LocalDB reads the way an agent
 * with no stored auto-accept preference does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h: { sent: Array<Record<string, unknown>> } = vi.hoisted((): { sent: Array<Record<string, unknown>> } => ({ sent: [] }));

vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    // LocalDB requests are answered as an agent with nothing stored, not recorded as frames.
    sendMessage: vi.fn(async (m: Record<string, unknown>): Promise<void> => {
      if (!(await import('@/test-utils/local-db-answers')).answerLocalDB(m, 'empty')) h.sent.push(m);
    }),
    sendLocalDBGet: vi.fn((): Promise<never> => Promise.reject(new Error('Key not found'))),
    sendLocalDBSet: vi.fn((): Promise<void> => Promise.resolve()),
    claimSession: vi.fn((): Promise<void> => Promise.resolve()),
  },
}));

import { handleIncomingRegistrationWithCid } from '../incoming-registration';
import { savePrivacySettings, DEFAULT_PRIVACY_SETTINGS } from '@/lib/privacy-settings';
import { peerRegistrationStore } from '@/lib/peer-registration-store';
import type { PendingRequestEntry } from '../types';

const ME: bigint = 7n;
// A distinct peer per test: the store is a singleton, and removing an entry
// persists, which the store refuses before it has ever read its stored list.
const REFUSED: bigint = 42n;
const QUEUED: bigint = 43n;
const CONTACT: bigint = 44n;
const EARLY: bigint = 45n;

function responds(): Array<Record<string, unknown>> {
  return h.sent.map((m) => m.PeerRegisterRespond as Record<string, unknown> | undefined)
    .filter((r): r is Record<string, unknown> => r !== undefined);
}

beforeEach(() => {
  h.sent = [];
  localStorage.clear();
});

describe('an incoming request from a stranger, through the real wiring', () => {
  it('is refused on the wire and never queued when strangers are refused', async () => {
    savePrivacySettings({ ...DEFAULT_PRIVACY_SETTINGS, acceptRequestsFromStrangers: false });

    await handleIncomingRegistrationWithCid(
      ME, REFUSED, 'mallory', new Map<string, PendingRequestEntry>(), (): boolean => false,
    );

    expect(responds()).toEqual([expect.objectContaining({ cid: ME, peer_cid: REFUSED, accept: false })]);
    expect(peerRegistrationStore.hasRequestFromPeer(REFUSED, ME)).toBe(false);
  });

  it('is queued for the user, and nothing is refused, when strangers are accepted', async () => {
    savePrivacySettings({ ...DEFAULT_PRIVACY_SETTINGS, acceptRequestsFromStrangers: true });

    await handleIncomingRegistrationWithCid(
      ME, QUEUED, 'mallory', new Map<string, PendingRequestEntry>(), (): boolean => false,
    );

    expect(responds()).toEqual([]);
    expect(peerRegistrationStore.hasRequestFromPeer(QUEUED, ME)).toBe(true);
  });

  it('leaves an existing contact alone when strangers are refused', async () => {
    savePrivacySettings({ ...DEFAULT_PRIVACY_SETTINGS, acceptRequestsFromStrangers: false });

    await handleIncomingRegistrationWithCid(
      ME, CONTACT, 'mallory', new Map<string, PendingRequestEntry>(), (peer: bigint): boolean => peer === CONTACT,
    );

    expect(responds()).toEqual([]);
  });

  // Live audit 2026-12-26: the list not loaded yet was read as "no contact", and a contact was refused.
  it('asks, and refuses nobody, while our contacts have not been read yet', async () => {
    savePrivacySettings({ ...DEFAULT_PRIVACY_SETTINGS, acceptRequestsFromStrangers: false });

    await handleIncomingRegistrationWithCid(
      ME, EARLY, 'ada', new Map<string, PendingRequestEntry>(), (): null => null,
    );

    expect(responds()).toEqual([]);
    expect(peerRegistrationStore.hasRequestFromPeer(EARLY, ME)).toBe(true);
  });
});

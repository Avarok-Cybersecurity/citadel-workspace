/**
 * The owner's composer still read "Message <name>, it sends when they accept" in a chat that was
 * accepted and connected. Acceptance was heard only from 'p2p:peer-registered', which a tab emits
 * when it sees a registration happen; an acceptance it never saw arrives only in the registry's
 * periodic refresh, 'p2p:peers-updated', and that was not listened to.
 *
 * No mocks: the production event emitter carries real events. Control: drop the
 * 'p2p:peers-updated' subscription in peer-status.ts and the second case fails.
 */
import { describe, expect, it } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { p2pRegistrationService } from '@/lib/p2p-registration-service';
import { listsRegistered, peerStatus } from '../peer-status';
import type { P2PMessengerManager } from '@/lib/p2p/p2p-messenger-manager';
import type { AcceptancePort } from '../chat-transport';

const PEER: { readonly cid: bigint; readonly name: string } = { cid: 2002n, name: 'bob' };

function acceptance(): AcceptancePort {
  // The acceptance port never reaches the messenger; it is the status port's other half.
  const port: AcceptancePort | null = peerStatus({} as P2PMessengerManager, PEER as never).acceptance;
  if (port === null) throw new Error('a direct chat has an acceptance port');
  return port;
}

describe('acceptance learned from the registry refresh', () => {
  it('reads the refresh for this peer only', () => {
    expect(listsRegistered({ registeredPeers: [{ cid: 2002n }] }, 2002n)).toBe(true);
    expect(listsRegistered({ registeredPeers: [{ cid: 3003n }] }, 2002n)).toBe(false);
    expect(listsRegistered({}, 2002n)).toBe(false);
  });

  it('clears the wait when a refresh lists the peer as registered', () => {
    let accepted: number = 0;
    const stop: () => void = acceptance().onChange((yes: boolean): void => { if (yes) accepted += 1; });
    eventEmitter.emit('p2p:peers-updated', { allPeers: [], registeredPeers: [{ cid: 3003n }] });
    expect(accepted).toBe(0);
    eventEmitter.emit('p2p:peers-updated', { allPeers: [], registeredPeers: [{ cid: 2002n }] });
    expect(accepted).toBe(1);
    stop();
    eventEmitter.emit('p2p:peers-updated', { allPeers: [], registeredPeers: [{ cid: 2002n }] });
    expect(accepted).toBe(1);
  });

  // Live audit 2026-12-26: a contact's chat, opened before the contacts were read, said "You aren't connected with …".
  it('denies nothing until the contacts are read, and then only what they do not list', () => {
    expect(p2pRegistrationService.isContact(PEER.cid)).toBeNull();
    expect(acceptance().accepted()).toBe(true);
    const heard: boolean[] = [];
    const stop: () => void = acceptance().onChange((yes: boolean): void => { heard.push(yes); });
    eventEmitter.emit('p2p:peers-updated', { allPeers: [], registeredPeers: [] });
    eventEmitter.emit('p2p:peers-updated', { allPeers: [], registeredPeers: [] });
    expect(heard).toEqual([false]);
    stop();
  });
});

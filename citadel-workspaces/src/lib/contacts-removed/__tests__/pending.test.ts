import { beforeEach, describe, expect, it } from 'vitest';
import { CONTACTS_REMOVED_EVENT, dismiss, installContactsRemoved, pendingFor, recordRegistrationMissing, registrationGone, type Bus } from '../pending';

class FakeBus implements Bus {
  readonly handlers: Map<string, ((message: unknown) => void)[]> = new Map<string, ((message: unknown) => void)[]>();
  readonly emitted: [string, unknown][] = [];
  on(event: string, handler: (message: unknown) => void): void {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  emit(event: string, payload?: unknown): void { this.emitted.push([event, payload]); }
  deliver(event: string, message: unknown): void { for (const h of this.handlers.get(event) ?? []) h(message); }
}

// One install per module, as in the app: every test shares this bus.
const bus: FakeBus = new FakeBus();
let leader: boolean = true;
installContactsRemoved(bus, (): boolean => leader, 'leader-wire');

function removal(cid: bigint, peer: bigint, endedBy: string | undefined): Record<string, unknown> {
  return { ContactsRemovedNotification: { cid, removed: [{ peer_cid: peer, peer_username: 'sam', ended_by: endedBy }] } };
}

describe('pending removals', () => {
  beforeEach(() => { dismiss(1n); dismiss(2n); bus.emitted.length = 0; leader = true; });

  it('keeps a removal for its own session only, and says which session changed', () => {
    bus.deliver('websocket-message', removal(1n, 9n, 'Peer'));
    expect(pendingFor(1n).map((c) => c.reason)).toEqual(['Peer']);
    expect(pendingFor(2n)).toEqual([]);
    expect(bus.emitted).toEqual([[CONTACTS_REMOVED_EVENT, 1n]]);
  });

  it('takes a relayed frame only in the leader', () => {
    leader = false;
    bus.deliver('leader-wire', removal(1n, 9n, 'Peer'));
    expect(pendingFor(1n)).toEqual([]);
    leader = true;
    bus.deliver('leader-wire', removal(1n, 9n, 'Peer'));
    expect(pendingFor(1n)).toHaveLength(1);
  });

  it('does not let a missing registration hide the reason the agent gave', () => {
    bus.deliver('websocket-message', removal(1n, 9n, 'ThisAccount'));
    recordRegistrationMissing(1n, 9n, 'sam');
    expect(pendingFor(1n).map((c) => c.reason)).toEqual(['ThisAccount']);
  });

  it('forgets what the person dismissed', () => {
    recordRegistrationMissing(1n, 9n, null);
    dismiss(1n);
    expect(pendingFor(1n)).toEqual([]);
  });

  it("turns the agent's missing-registration dial failure into a notice, and nothing else", () => {
    expect(registrationGone(bus, 2n, 9n, 'find_target FAILED: Target pair not found')).toBe(false);
    expect(pendingFor(2n)).toEqual([]);
    expect(registrationGone(bus, 2n, 9n, 'Registration missing with peer 9')).toBe(true);
    expect(pendingFor(2n)).toEqual([{ peerCid: 9n, peerUsername: null, reason: 'Unknown' }]);
    expect(bus.emitted).toEqual([[CONTACTS_REMOVED_EVENT, 2n]]);
  });
});

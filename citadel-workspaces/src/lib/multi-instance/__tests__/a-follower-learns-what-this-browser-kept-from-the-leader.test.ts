import { describe, expect, it } from 'vitest';
import { createValueStore, type ValueStore } from '../../value-store';
import { NOTHING_KEPT, type KeptHistory } from '../../agent-conversations/kept-history';
import { installKeptHistoryRelay, keptHistoryFromChannel } from '../kept-history-relay';

const KEPT: KeptHistory = { until: 'agent-updated', conversations: [{ cid: 5n, peer_cid: 7n }] };

function tab(isLeader: boolean): { store: ValueStore<KeptHistory>; sent: KeptHistory[]; registers: () => void } {
  const store: ValueStore<KeptHistory> = createValueStore<KeptHistory>('kept-history-test', NOTHING_KEPT);
  const sent: KeptHistory[] = [];
  let registered: (payload: unknown) => void = (): void => undefined;
  installKeptHistoryRelay({
    store, isLeader: (): boolean => isLeader,
    on: (event: string, handler: (payload: unknown) => void): void => { if (event === 'instance:registered') registered = handler; },
    send: (kept: KeptHistory): void => { sent.push(kept); },
  });
  return { store, sent, registers: (): void => registered({}) };
}

describe('what this browser still keeps reaches every tab', () => {
  it('as it changes, and again for a tab that starts later', () => {
    const leader: ReturnType<typeof tab> = tab(true);
    leader.store.set(KEPT);
    leader.registers();
    expect(leader.sent).toEqual([KEPT, KEPT]);
  });

  it('from the leader only', () => {
    const follower: ReturnType<typeof tab> = tab(false);
    follower.store.set(KEPT);
    follower.registers();
    expect(follower.sent).toEqual([]);
  });

  it('whole, or not at all', () => {
    expect(keptHistoryFromChannel(structuredClone(KEPT))).toEqual(KEPT);
    for (const wrong of [null, {}, { ...KEPT, until: 'never' }, { ...KEPT, conversations: [{ cid: '5', peer_cid: 7n }] }, { until: 'retried' }]) {
      expect(keptHistoryFromChannel(wrong)).toBeNull();
    }
  });
});

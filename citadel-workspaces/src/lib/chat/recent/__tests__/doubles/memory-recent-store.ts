/**
 * The production recent store over a LocalDB held in memory, for tests that build a real
 * transport: the agent's LocalDB is I/O behind a WebSocket, so it is the one part replaced.
 */
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import type { LocalDbPort } from '@/lib/host-ports/agent-local-db';
import { chatRecentStore, type RecentStore } from '../../recent-store';

export function memoryRecentStore(now: () => number): RecentStore {
  const kept: Map<string, Uint8Array> = new Map<string, Uint8Array>();
  const db: LocalDbPort = {
    get: async (cid: bigint, key: string): Promise<{ readonly value: Uint8Array } | null> => {
      const value: Uint8Array | undefined = kept.get(`${cid.toString()}/${key}`);
      return value === undefined ? null : { value: value.slice() };
    },
    set: async (cid: bigint, key: string, value: Uint8Array): Promise<void> => { kept.set(`${cid.toString()}/${key}`, value.slice()); },
    delete: async (cid: bigint, key: string): Promise<void> => { kept.delete(`${cid.toString()}/${key}`); },
  };
  return chatRecentStore({ db, locks: memoryExclusiveLocks(), now });
}

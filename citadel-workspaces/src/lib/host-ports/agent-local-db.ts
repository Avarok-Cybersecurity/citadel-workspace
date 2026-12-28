/**
 * The agent's per-account key-value store (LocalDB) as a port. Every request names the account's
 * cid, which the agent admits only for the connection that owns that session.
 */
import { websocketService } from '@/lib/websocket-service';

/** The agent's key-value requests for a session (websocketService.sendLocalDB*). */
export interface LocalDbPort {
  get(cid: bigint, key: string): Promise<{ readonly value: Uint8Array } | null>;
  set(cid: bigint, key: string, value: Uint8Array): Promise<void>;
  delete(cid: bigint, key: string): Promise<void>;
}

export const agentLocalDb: LocalDbPort = {
  get: (cid: bigint, key: string): Promise<{ readonly value: Uint8Array } | null> => websocketService.sendLocalDBGet(cid, key),
  set: (cid: bigint, key: string, value: Uint8Array): Promise<void> => websocketService.sendLocalDBSet(cid, key, value),
  delete: (cid: bigint, key: string): Promise<void> => websocketService.sendLocalDBDelete(cid, key),
};

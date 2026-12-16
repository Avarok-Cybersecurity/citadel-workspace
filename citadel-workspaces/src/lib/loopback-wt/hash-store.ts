/**
 * The installed agent's certificate hashes this browser has seen work, kept so the next visit
 * connects without the menu-bar link.
 *
 * Written ONLY from an announcement received on a connected session (loopback-webtransport.ts
 * `onAnnouncement`): the set is replaced by the agent's own list (the hash it serves, then the next
 * one), so a hash the agent has retired is dropped and a link nobody connected with is never kept.
 * Read before every WebTransport attempt.
 *
 * Pure over a one-record key-value port (SBIO): idb-hash-store.ts is the IndexedDB one.
 */
import { isCertHashHex } from './cert-hash';

export interface HashRecordPort {
  read(): Promise<unknown>;
  write(record: StoredHashes): Promise<void>;
}

export interface StoredHashes {
  readonly v: 1;
  readonly port: number;
  readonly hashes: readonly string[];
  readonly savedAtMs: number;
}

function isStoredHashes(value: unknown): value is StoredHashes {
  const r: Partial<StoredHashes> | null = value as Partial<StoredHashes> | null;
  return r !== null && typeof r === 'object' && r.v === 1 && Number.isInteger(r.port)
    && Array.isArray(r.hashes) && r.hashes.length >= 1 && r.hashes.length <= 2
    && r.hashes.every((h: unknown): boolean => typeof h === 'string' && isCertHashHex(h))
    && typeof r.savedAtMs === 'number';
}

/** The stored hashes for `port`; none for another port, or a record this version cannot read. */
export async function storedHashesFor(port: HashRecordPort, agentPort: number): Promise<readonly string[]> {
  return (await storedHashesAmong(port, [agentPort]))?.hashes ?? [];
}

/** Where the agent last announced, and what: the port it announced on is one of `agentPorts`. */
export interface StoredSighting {
  readonly port: number;
  readonly hashes: readonly string[];
}

/**
 * The stored hashes and the port they were announced on, when that port is one of `agentPorts`
 * (wtPortsFor): an agent that fell back to another port is found there again without the link,
 * and without dialling ports it was never seen on. Null otherwise.
 */
export async function storedHashesAmong(port: HashRecordPort, agentPorts: readonly number[]): Promise<StoredSighting | null> {
  const record: unknown = await port.read();
  return isStoredHashes(record) && agentPorts.includes(record.port) ? { port: record.port, hashes: record.hashes } : null;
}

/** Replace the set with what the connected agent announced. Refuses a list the agent would never send. */
export async function rememberAnnouncement(port: HashRecordPort, agentPort: number, hashes: readonly string[], nowMs: number): Promise<void> {
  const record: StoredHashes = { v: 1, port: agentPort, hashes: [...hashes], savedAtMs: nowMs };
  if (!isStoredHashes(record)) throw new Error('refusing to store a certificate announcement the agent could not have sent');
  await port.write(record);
}

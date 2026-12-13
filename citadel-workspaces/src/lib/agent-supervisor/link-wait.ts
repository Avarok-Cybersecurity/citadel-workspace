/**
 * Which peers the agent is dialling, or waiting to dial again after a failed attempt: their
 * link is down, so a message to them waits for it rather than for a receipt (delivery-wait.ts).
 *
 * The supervisor already says so (agent `kernel/supervisor/wire.rs`): `Healing` for a peer is a
 * dial under way, `Degraded` with nothing `retrying` is a dial that failed and waits its
 * backoff, and `Healed` is the link back. `Degraded` retrying `DirectRoute` is a peer reached
 * over the server relay: connected, so not waiting. Pure but for the one map; status.ts feeds it.
 */
import { SUPERVISOR_NOTIFICATION } from '@/types/agent-supervisor';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface LinkWait {
  cid: bigint;
  peerCid: bigint;
  waiting: boolean;
}

/** What a wire message says of a peer's link; null for anything else. */
export function readLinkWait(message: unknown): LinkWait | null {
  const unwrapped: unknown = isRecord(message) && isRecord(message.Response) ? message.Response : message;
  if (!isRecord(unwrapped)) return null;
  const body: unknown = unwrapped[SUPERVISOR_NOTIFICATION];
  if (!isRecord(body) || typeof body.cid !== 'bigint' || typeof body.peer_cid !== 'bigint') return null;
  // serde-wasm-bindgen hands a Rust None to JavaScript as undefined, not null.
  const retrying: unknown = body.retrying ?? null;
  const dialling: boolean = (body.state === 'Healing' || body.state === 'Degraded') && retrying === null;
  return { cid: body.cid, peerCid: body.peer_cid, waiting: dialling };
}

const waiting: Map<bigint, Set<bigint>> = new Map<bigint, Set<bigint>>();

/** Records `wait`; returns whether it changed what `awaitsLink` answers. */
export function recordLinkWait(wait: LinkWait): boolean {
  const before: boolean = awaitsLink(wait.cid, wait.peerCid);
  const peers: Set<bigint> = waiting.get(wait.cid) ?? new Set<bigint>();
  if (wait.waiting) peers.add(wait.peerCid); else peers.delete(wait.peerCid);
  if (peers.size === 0) waiting.delete(wait.cid); else waiting.set(wait.cid, peers);
  return before !== wait.waiting;
}

/** Whether session `cid`'s link to `peerCid` is down while the agent dials it. */
export function awaitsLink(cid: bigint | null, peerCid: bigint | null): boolean {
  return cid !== null && peerCid !== null && (waiting.get(cid)?.has(peerCid) ?? false);
}

/** Forgets every wait: the socket that reported them is gone. Returns whether any was known. */
export function clearLinkWaits(): boolean {
  const hadAny: boolean = waiting.size > 0;
  waiting.clear();
  return hadAny;
}

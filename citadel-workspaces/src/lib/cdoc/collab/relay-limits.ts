/**
 * The server's limits on the Documents sub-protocol, as this client must respect them.
 *
 * MIRRORS the kernel's required `[documents]` table (parent
 * `docker/workspace-server/kernel.toml`, read by `kernel/documents/mod.rs`); the protocol does
 * not announce them, so the client holds this one copy, and `relay-limits-mirror.test.ts`
 * fails when it disagrees with the kernel's file. The sender and its rate limiter read it from
 * here and nowhere else.
 */
export interface DocumentsRelayLimits {
  /** `max_update_bytes`: the largest single CRDT update `Append` accepts. */
  readonly maxUpdateBytes: number;
  /** `max_snapshot_bytes`: the largest snapshot `StoreSnapshot` accepts. */
  readonly maxSnapshotBytes: number;
  /** `max_awareness_bytes`: the largest awareness payload relayed. */
  readonly maxAwarenessBytes: number;
  /** `awareness_per_second`: awareness payloads one session may send per second. */
  readonly awarenessPerSecond: number;
  /** `appends_per_second`: Appends one account may send per second, over all its documents. */
  readonly appendsPerSecond: number;
  /** `pulls_per_second`: Pulls one account may send per second, over all its documents. */
  readonly pullsPerSecond: number;
}

export const DOCUMENTS_RELAY_LIMITS: DocumentsRelayLimits = {
  maxUpdateBytes: 65_536,
  maxSnapshotBytes: 4_194_304,
  maxAwarenessBytes: 4_096,
  awarenessPerSecond: 10,
  appendsPerSecond: 50,
  pullsPerSecond: 10,
};

/**
 * The cdoc-crdt wire format the editor's updates and snapshots are written in: cdoc-crdt's
 * `FORMAT_VERSION` (format 3, citadel-docs 052f527: concurrent typing at one place keeps each
 * person's run whole). Sent as `doc_version` on every Append and StoreSnapshot.
 */
export const CDOC_CRDT_DOC_VERSION: number = 3;

/**
 * The oldest format the engine still reads (cdoc-crdt's `OLDEST_READ_FORMAT_VERSION`): a
 * format 2 document upgrades in place, nothing in it moving.
 */
export const CDOC_CRDT_OLDEST_DOC_VERSION: number = 2;

/** Whether a client that writes format `writes` reads a payload in format `received`. */
export function readsDocVersion(received: number, writes: number): boolean {
  return received >= CDOC_CRDT_OLDEST_DOC_VERSION && received <= writes;
}

/** Why `subject`, in format `received`, was not applied by a client that writes `writes`. */
export function docVersionText(subject: string, received: number, writes: number): string {
  return received > writes
    ? `Update Citadel to open this document: ${subject} is in document format ${received}, from a newer Citadel than this one (format ${writes})`
    : `${subject} is in document format ${received}; this client reads formats ${CDOC_CRDT_OLDEST_DOC_VERSION} to ${writes}`;
}

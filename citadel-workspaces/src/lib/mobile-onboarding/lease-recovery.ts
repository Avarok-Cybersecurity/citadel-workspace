/**
 * A mirror refused because the browser's standby knows a NEWER lease than the installed agent
 * holds (`LeaseHeld`), and how the page gets out of it. Pure over its two ports.
 *
 * Lease generations come from the clock, and a renewal keeps its generation. So once anything
 * gives the standby a lease newer than the one the installed agent goes on renewing (the browser's
 * own agent claiming the accounts while the installed one was away, say), the standby refuses to
 * follow the older lease on every mirror, for good: the copy freezes and the notice never clears.
 * Nothing but the installed agent taking a lease above both ends it, and nothing made it do so.
 *
 * So the page makes it: a proper hand-over where the browser's agent was the writer, so what it
 * did meanwhile goes to the installed agent and none of the standby's records is dropped; and a
 * lease taken above the standby's, carrying nothing, where the standby only ever followed the
 * installed agent and so holds nothing but its copies.
 *
 * Loaded only when a mirror is refused over the lease (installed-agent-writer.ts), off the landing path.
 */
import {
  exportAccountRecords, importAccountRecords, writerLease,
  type AccountRecord, type AccountRecords, type AccountRecordsImported, type HandoverPort, type PageValuesTaken, type WriterLease,
} from 'citadel-internal-service-wasm-client';

export type LeaseRecovered =
  /** The browser's agent had been the writer: `written` of its records went to the installed agent. */
  | { readonly kind: 'handed-over'; readonly lease: WriterLease; readonly written: number }
  /** The standby only followed: the installed agent took a lease above the one it knew. */
  | { readonly kind: 'lease-taken'; readonly lease: WriterLease };

/** Every account record the browser has, into the installed agent, under a lease it takes above both. */
export async function giveTheBrowsersRecords(
  standby: HandoverPort, installed: HandoverPort, leaseTtlMs: bigint, installedReads: () => Promise<PageValuesTaken>,
): Promise<AccountRecordsImported> {
  const all: AccountRecords = await exportAccountRecords(standby, null);
  // The window's values stay in the browser, which still has them: they are not account records.
  const records: AccountRecords = { ...all, records: all.records.filter((r: AccountRecord): boolean => r.key !== 'PageValues') };
  return importAccountRecords(installed, records, { TakeLease: { ttl_ms: leaseTtlMs } }, await installedReads());
}

/** Throws what either side refuses, or a failed request: nothing is dropped, and the standby keeps all of it. */
export async function recoverRefusedLease(
  standby: HandoverPort, installed: HandoverPort, leaseTtlMs: bigint, installedReads: () => Promise<PageValuesTaken>,
): Promise<LeaseRecovered> {
  const known: WriterLease | null = await writerLease(standby);
  if (known === null) throw new Error('the standby refused a lease while knowing none');
  if (known.holder === 'InPageAgent') {
    const taken: AccountRecordsImported = await giveTheBrowsersRecords(standby, installed, leaseTtlMs, installedReads);
    return { kind: 'handed-over', lease: taken.lease, written: taken.written.length };
  }
  const taken: AccountRecordsImported = await importAccountRecords(installed, { lease: known, records: [] }, { TakeLease: { ttl_ms: leaseTtlMs } }, 'predates-page-values');
  return { kind: 'lease-taken', lease: taken.lease };
}

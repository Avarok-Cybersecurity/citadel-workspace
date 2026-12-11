/**
 * A page that finds the installed agent at once, with nothing to hand over itself
 * (citadel-internal-service docs/AGENT-HANDOVER.md, "Coming back"): whether the browser's agent
 * worked on the accounts since the installed one last did, and if so, giving them back before
 * anything is sent. The browser's store is read by a standby, so no agent runs on it.
 */
import { exportAccountRecords, importAccountRecords, writerLease, type HandoverPort } from './handover.js';
import type { AccountRecordsImported } from '../types/AccountRecordsImported.js';
import type { WriterLease } from '../types/WriterLease.js';

export type BroughtBack =
    /** The browser's agent never had accounts here: there is nothing to give, and nothing to copy to. */
    | { readonly kind: 'never-here' }
    /** The installed agent was the last to have them, as far as the browser's store says: `lease`. */
    | { readonly kind: 'already-there'; readonly lease: WriterLease }
    /** The browser's had them; the installed agent has taken them, and `written` of them as newer. */
    | { readonly kind: 'given-back'; readonly lease: WriterLease; readonly written: AccountRecordsImported['written'] };

export async function bringAccountsBack(standby: HandoverPort, installed: HandoverPort, leaseTtlMs: bigint): Promise<BroughtBack> {
    const lease = await writerLease(standby);
    if (lease === null) return { kind: 'never-here' };
    if (lease.holder === 'InstalledAgent') return { kind: 'already-there', lease };
    const records = await exportAccountRecords(standby, null);
    const taken = await importAccountRecords(installed, records, { TakeLease: { ttl_ms: leaseTtlMs } });
    return { kind: 'given-back', lease: taken.lease, written: taken.written };
}

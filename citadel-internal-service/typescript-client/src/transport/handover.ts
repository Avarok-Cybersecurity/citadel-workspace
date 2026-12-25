/**
 * Moving accounts between the installed agent and the in-page agent without a password
 * (citadel-internal-service docs/AGENT-HANDOVER.md). One writer at a time, decided by the
 * writer lease; records carry generations and the newest wins.
 *
 * Every step goes through a `HandoverPort`: the agent the page's WASM client is bound to (the
 * caller correlates the answer by `request_id`, as for any request), or a `StandbyAgent`.
 */
import type { AccountRecords } from '../types/AccountRecords.js';
import type { AccountRecordsImported } from '../types/AccountRecordsImported.js';
import type { HandoverRefusal } from '../types/HandoverRefusal.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { LeaseIntent } from '../types/LeaseIntent.js';
import type { WriterLease } from '../types/WriterLease.js';

/** An agent the page can ask the three handover requests of. */
export interface HandoverPort {
    /** Sends `request` and resolves to the answer carrying its `request_id`. */
    request(request: InternalServiceRequest): Promise<InternalServiceResponse>;
}

/** The agent refused a step; `reason` is what the page acts on. */
export class HandoverRefusedError extends Error {
    constructor(readonly reason: HandoverRefusal, message: string) {
        super(message);
        this.name = 'HandoverRefusedError';
    }
}

function answer<K extends string>(response: InternalServiceResponse, kind: K): unknown {
    const r = response as Record<string, unknown>;
    if ('HandoverFailure' in r) {
        const failure = r.HandoverFailure as { reason: HandoverRefusal; message: string };
        throw new HandoverRefusedError(failure.reason, failure.message);
    }
    if (!(kind in r)) throw new Error(`expected ${kind}, got ${Object.keys(r).join(',')}`);
    return r[kind];
}

/**
 * A lease as it crosses from the agent: the WASM client renders Rust's `None` as `undefined`,
 * the socket JSON as `null`. Read once here, so every check after compares with `null`.
 */
function leaseOf(lease: WriterLease | null | undefined): WriterLease | null {
    return lease ?? null;
}

/**
 * Every record the agent holds, stamped. `renewLeaseForMs` extends its lease when it holds it. The
 * window's values (`PageValues`) are asked for too; `importAccountRecords` leaves them out where
 * the importer cannot read them.
 */
export async function exportAccountRecords(port: HandoverPort, renewLeaseForMs: bigint | null): Promise<AccountRecords> {
    const response = await port.request({
        ExportAccountRecords: { request_id: crypto.randomUUID(), renew_lease_for_ms: renewLeaseForMs, with_page_values: true, with_file_keys: false },
    });
    const { records } = answer(response, 'AccountRecordsExported') as { records: AccountRecords };
    return { ...records, lease: leaseOf(records.lease) };
}

/**
 * Whether an importer reads the window's values: a standby always does (it is this page's own
 * build); an installed agent says so as it greets (`takes_page_values`). One that does not would
 * refuse the whole set over a kind it cannot read.
 */
export type PageValuesTaken = 'takes-page-values' | 'predates-page-values';

export async function importAccountRecords(
    port: HandoverPort,
    given: AccountRecords,
    lease: LeaseIntent,
    pageValues: PageValuesTaken,
): Promise<AccountRecordsImported> {
    const records: AccountRecords = pageValues === 'takes-page-values'
        ? given
        : { ...given, records: given.records.filter((r) => r.key !== 'PageValues') };
    const response = await port.request({ ImportAccountRecords: { request_id: crypto.randomUUID(), records, lease } });
    return answer(response, 'AccountRecordsImported') as AccountRecordsImported;
}

export async function writerLease(port: HandoverPort): Promise<WriterLease | null> {
    const response = await port.request({ GetWriterLease: { request_id: crypto.randomUUID() } });
    return leaseOf((answer(response, 'WriterLeaseState') as { lease: WriterLease | null | undefined }).lease);
}

/** How long until `lease` lapses and the in-page agent may take over; 0 when it has. */
export function leaseLapsesInMs(lease: WriterLease | null, nowMs: number): number {
    if (lease === null || lease.holder !== 'InstalledAgent') return 0;
    return Math.max(0, Number(lease.expires_at_ms) - nowMs);
}

/** What `handOverToInstalledAgent` needs of the page: each step of moving its WASM client. */
export interface HandOverSteps {
    /** The active in-page agent, still bound. */
    readonly inPage: HandoverPort;
    /** Closes the WASM client and ends the in-page agent (its worker and Web Lock with it). */
    endInPage(): Promise<void>;
    /** Binds the WASM client to the installed agent. */
    bindInstalled(): Promise<HandoverPort>;
    /** What the installed agent said as it greeted, asked once it is bound. */
    installedPageValues(): Promise<PageValuesTaken>;
    /** Starts the in-page agent as a standby over the same store. */
    startStandby(): Promise<HandoverPort>;
    /** How long the installed agent's lease lasts unrenewed; mirror more often than this. */
    readonly leaseTtlMs: bigint;
}

export interface HandedOver {
    readonly installed: HandoverPort;
    readonly standby: HandoverPort;
    readonly lease: WriterLease;
    /** The records the installed agent took as newer than its own. */
    readonly written: AccountRecordsImported['written'];
}

/**
 * Browser to agent, when the installed agent appears. The in-page agent's records are taken
 * before it ends, so nothing is written after them; the installed agent then signs each kept
 * session in with its resume credential, and the page claims them (`ClaimSession`).
 */
export async function handOverToInstalledAgent(steps: HandOverSteps): Promise<HandedOver> {
    const records = await exportAccountRecords(steps.inPage, null);
    await steps.endInPage();
    const installed = await steps.bindInstalled();
    const { written } = await importAccountRecords(installed, records, { TakeLease: { ttl_ms: steps.leaseTtlMs } }, await steps.installedPageValues());
    const standby = await steps.startStandby();
    const lease = await mirrorInstalledAgent(installed, standby, steps.leaseTtlMs);
    return { installed, standby, lease, written };
}

/**
 * Agent to browser, while the installed agent is the writer: its records, newest-wins, into the
 * standby's store, and its lease renewed for `leaseTtlMs`. Call at an interval shorter than that.
 * An install from before handover holds no lease yet: it takes one first (an import of nothing),
 * so the standby has a writer to follow.
 */
export async function mirrorInstalledAgent(
    installed: HandoverPort,
    standby: HandoverPort,
    leaseTtlMs: bigint,
): Promise<WriterLease> {
    let records = await exportAccountRecords(installed, leaseTtlMs);
    if (records.lease === null) {
        await importAccountRecords(installed, { lease: null, records: [] }, { TakeLease: { ttl_ms: leaseTtlMs } }, 'predates-page-values');
        records = await exportAccountRecords(installed, leaseTtlMs);
    }
    return (await importAccountRecords(standby, records, 'FollowLease', 'takes-page-values')).lease;
}

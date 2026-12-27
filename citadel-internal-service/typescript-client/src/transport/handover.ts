/**
 * Moving accounts between the installed agent and the in-page agent without a password
 * (citadel-internal-service docs/AGENT-HANDOVER.md). One writer at a time, decided by the
 * writer lease; records carry generations and the newest wins.
 *
 * Every step goes through a `HandoverPort`: the agent the page's WASM client is bound to (the
 * caller correlates the answer by `request_id`, as for any request), or a `StandbyAgent`.
 */
import type { AccountRecordKey } from '../types/AccountRecordKey.js';
import type { AccountRecords } from '../types/AccountRecords.js';
import type { AccountRecordsExported } from '../types/AccountRecordsExported.js';
import type { AccountRecordsImported } from '../types/AccountRecordsImported.js';
import type { HandoverRefusal } from '../types/HandoverRefusal.js';
import type { HandoverRefusalDetail } from '../types/HandoverRefusalDetail.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { LeaseIntent } from '../types/LeaseIntent.js';
import type { UnsentApart } from '../types/UnsentApart.js';
import type { WriterLease } from '../types/WriterLease.js';

/** An agent the page can ask the three handover requests of. */
export interface HandoverPort {
    /** Sends `request` and resolves to the answer carrying its `request_id`. */
    request(request: InternalServiceRequest): Promise<InternalServiceResponse>;
}

/** The agent refused a step; `reason` is what the page acts on, `detail` the finer cause where the agent names one. */
export class HandoverRefusedError extends Error {
    constructor(readonly reason: HandoverRefusal, message: string, readonly detail: HandoverRefusalDetail | null) {
        super(message);
        this.name = 'HandoverRefusedError';
    }
}

function answer<K extends string>(response: InternalServiceResponse, kind: K): unknown {
    const r = response as Record<string, unknown>;
    if ('HandoverFailure' in r) {
        const failure = r.HandoverFailure as { reason: HandoverRefusal; message: string; detail?: HandoverRefusalDetail | null };
        throw new HandoverRefusedError(failure.reason, failure.message, failure.detail ?? null);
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
 * window's values (`PageValues`) and the accounts' file keys (`FileKeys`) are asked for too, and an
 * agent that lends file keys refuses an asker that does not ask; `importAccountRecords` leaves out
 * what the importer cannot read.
 */
export async function exportAccountRecords(port: HandoverPort, renewLeaseForMs: bigint | null): Promise<AccountRecords> {
    return (await lent(port, renewLeaseForMs)).records;
}

/** The kept sessions alone, of the page's own agent, whatever became of its other records. */
export async function exportKeptSessions(standby: HandoverPort): Promise<AccountRecords> {
    return (await lent(standby, null, true)).records;
}

async function lent(port: HandoverPort, renewLeaseForMs: bigint | null, onlyKeptSessions = false): Promise<AccountRecordsExported> {
    const response = await port.request({
        ExportAccountRecords: { request_id: crypto.randomUUID(), renew_lease_for_ms: renewLeaseForMs, with_page_values: true, with_file_keys: true, only_kept_sessions: onlyKeptSessions },
    });
    const given = answer(response, 'AccountRecordsExported') as AccountRecordsExported;
    return { ...given, records: { ...given.records, lease: leaseOf(given.records.lease) } };
}

/**
 * Which of the kinds added since the first handover an importer reads, the latest it knows: a
 * standby reads every one (it is this page's own build); an installed agent says so as it greets
 * (`takes_page_values`, then `lends_file_keys`). One that does not would refuse the whole set over
 * a kind it cannot read.
 */
export type PageValuesTaken = 'predates-page-values' | 'takes-page-values' | 'lends-file-keys';

/** The kinds an importer cannot read. */
const UNREAD_BY: { readonly [K in PageValuesTaken]: readonly AccountRecordKey[] } = {
    'predates-page-values': ['PageValues', 'FileKeys'],
    'takes-page-values': ['FileKeys'],
    'lends-file-keys': [],
};

export async function importAccountRecords(
    port: HandoverPort,
    given: AccountRecords,
    lease: LeaseIntent,
    pageValues: PageValuesTaken,
): Promise<AccountRecordsImported> {
    const unread = UNREAD_BY[pageValues];
    const records: AccountRecords = { ...given, records: given.records.filter((r) => !unread.includes(r.key)) };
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
    /** `installed`, shown by `standby` which accounts this browser has before it is asked for any (account-proof.ts). */
    showing(standby: HandoverPort, installed: HandoverPort): HandoverPort;
    /** How long the installed agent's lease lasts unrenewed; mirror more often than this. */
    readonly leaseTtlMs: bigint;
}

export interface HandedOver {
    readonly installed: HandoverPort;
    readonly standby: HandoverPort;
    readonly lease: WriterLease;
    /** Whether it copies its records back: one that keeps them to itself has the accounts all the same. */
    readonly lends: boolean;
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
    const { written, lease: taken } = await importAccountRecords(installed, records, { TakeLease: { ttl_ms: steps.leaseTtlMs } }, await steps.installedPageValues());
    const standby = await steps.startStandby();
    const shown = steps.showing(standby, installed);
    try {
        const { lease } = await mirrorInstalledAgent(shown, standby, steps.leaseTtlMs);
        return { installed: shown, standby, lease, lends: true, written };
    } catch (error) {
        if (!lendsNothing(error)) throw error;
        await followAfterGiving(standby, taken);
        return { installed: shown, standby, lease: taken, lends: false, written };
    }
}

/** The installed agent keeps its records to itself on this system: it answers no later copy either. */
export function lendsNothing(error: unknown): boolean {
    return error instanceof HandoverRefusedError && error.detail === 'NotOnThisSystem';
}

/**
 * The browser gave its accounts to an installed agent that copies nothing back: it follows that
 * agent's `lease` from the giving, with no records, so its own copy is known to be as old as that.
 * A browser that follows already is left as it is: its copy is older than `lease`.
 */
export async function followAfterGiving(standby: HandoverPort, lease: WriterLease): Promise<void> {
    if ((await writerLease(standby))?.holder !== 'InPageAgent') return;
    await importAccountRecords(standby, { lease, records: [] }, 'FollowLease', 'lends-file-keys');
}

/** One copy of the installed agent's records into the browser. */
export interface Mirrored {
    /** The lease it renewed. */
    readonly lease: WriterLease;
    /** Accounts the installed agent could not read: not in the copy, and not removed. */
    readonly leftOut: readonly bigint[];
    /** Accounts it kept back, since this browser has not shown it has them: likewise. */
    readonly notProved: readonly bigint[];
    /** Every account the browser holds after it; null from an agent that does not say. */
    readonly holds: readonly bigint[] | null;
    /** Accounts the browser kept its own copy of: it has a recovery root the installed agent lacks. */
    readonly keptOwn: readonly bigint[];
    /** Messages that go out only from this browser: the installed agent has another account of that number. */
    readonly unsentApart: readonly UnsentApart[];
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
): Promise<Mirrored> {
    let copy = await lent(installed, leaseTtlMs);
    if (copy.records.lease === null) {
        await importAccountRecords(installed, { lease: null, records: [] }, { TakeLease: { ttl_ms: leaseTtlMs } }, 'predates-page-values');
        copy = await lent(installed, leaseTtlMs);
    }
    const { lease, holds, kept_own, unsent_apart } = await importAccountRecords(standby, copy.records, 'FollowLease', 'lends-file-keys');
    return { lease, leftOut: copy.left_out ?? [], notProved: copy.not_proved ?? [], holds: holds ?? null, keptOwn: kept_own ?? [], unsentApart: unsent_apart ?? [] };
}

/**
 * The notes of accounts deleted in the browser while the installed agent was away, on their way
 * through the page: it carries them, and what the installed agent says of them, and reads neither.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bringAccountsBack } from './handover-return.js';
import { handOverToInstalledAgent, type HandoverPort } from './handover.js';
import type { AccountRecords } from '../types/AccountRecords.js';
import type { RemovalNote } from '../types/RemovalNote.js';
import type { SettledRemoval } from '../types/SettledRemoval.js';
import type { WriterLease } from '../types/WriterLease.js';

const NOTE: RemovalNote = { cid: 7n, act: 'Deleted', public_key: new Uint8Array([1]), made_at_ms: 9n, signature: new Uint8Array([2]) };
const SETTLED: SettledRemoval = { cid: 7n, made_at_ms: 9n };
const lease = (holder: WriterLease['holder']): WriterLease => ({ holder, generation: 4n, expires_at_ms: 10_000n });

/** An agent that gives `gives` with its records, and keeps what it is given. */
function agent(gives: Pick<AccountRecords, 'removed' | 'settled'>, taken: AccountRecords[]): HandoverPort {
    return {
        async request(r) {
            if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: lease('InPageAgent'), request_id: null } };
            if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: lease('InstalledAgent'), records: [], ...gives }, request_id: null } };
            if (!('ImportAccountRecords' in r)) throw new Error(`unscripted ${Object.keys(r)[0]}`);
            taken.push(r.ImportAccountRecords.records);
            return { AccountRecordsImported: { cid: 0n, lease: lease('InstalledAgent'), written: [], request_id: null } };
        },
    };
}

describe('notes of deleted accounts', () => {
    it('go to the installed agent, and its answer to the browser with the first copy', async () => {
        const [toInstalled, toStandby]: AccountRecords[][] = [[], []];
        const installed = agent({ settled: [SETTLED] }, toInstalled);
        await handOverToInstalledAgent({
            inPage: agent({ removed: [NOTE] }, []),
            endInPage: async () => undefined,
            bindInstalled: async () => installed,
            installedPageValues: async () => 'predates-page-values',
            startStandby: async () => agent({}, toStandby),
            showing: (_standby, port) => port,
            leaseTtlMs: 15_000n,
        });
        assert.deepEqual(toInstalled.map((given) => given.removed), [[NOTE]]);
        assert.deepEqual(toStandby.map((copy) => copy.settled), [[SETTLED]]);
    });

    it('go to the installed agent from a page that opens on it', async () => {
        const toInstalled: AccountRecords[] = [];
        await bringAccountsBack(agent({ removed: [NOTE] }, []), agent({}, toInstalled), 15_000n, async () => 'lends-file-keys');
        assert.deepEqual(toInstalled.map((given) => given.removed), [[NOTE]]);
    });
});

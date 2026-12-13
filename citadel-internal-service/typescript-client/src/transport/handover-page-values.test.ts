/**
 * The window's values (`PageValues`) cross only to an importer that reads them: a standby, or an
 * installed agent that greets with `takes_page_values`. An older agent would refuse the whole set.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportAccountRecords, handOverToInstalledAgent, importAccountRecords, mirrorInstalledAgent, type HandoverPort, type PageValuesTaken } from './handover.js';
import type { AccountRecord } from '../types/AccountRecord.js';
import type { AccountRecordKey } from '../types/AccountRecordKey.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { WriterLease } from '../types/WriterLease.js';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 10_000n };
const record = (key: AccountRecordKey): AccountRecord => ({ key, generation: { lease: 1n, seq: 1n }, bytes: new Uint8Array([1]) });
const RECORDS = { lease: LEASE, records: [record('Identity'), record('PageValues')] };

/** A port that answers every export with RECORDS and keeps what each import carried. */
function port(asked: InternalServiceRequest[]): HandoverPort {
    return {
        async request(request: InternalServiceRequest): Promise<InternalServiceResponse> {
            asked.push(request);
            if ('ExportAccountRecords' in request) return { AccountRecordsExported: { cid: 0n, records: RECORDS, request_id: null } };
            return { AccountRecordsImported: { cid: 0n, lease: LEASE, written: [], request_id: null } };
        },
    };
}

const importedKeys = (asked: readonly InternalServiceRequest[]): AccountRecordKey[] =>
    asked.flatMap((r) => ('ImportAccountRecords' in r ? r.ImportAccountRecords.records.records.map((x) => x.key) : []));

async function handedTo(installedSays: PageValuesTaken): Promise<{ installed: AccountRecordKey[]; standby: AccountRecordKey[] }> {
    const [installed, standby]: InternalServiceRequest[][] = [[], []];
    await handOverToInstalledAgent({
        inPage: port([]),
        endInPage: async () => undefined,
        bindInstalled: async () => port(installed),
        installedPageValues: async () => installedSays,
        startStandby: async () => port(standby),
        leaseTtlMs: 15_000n,
    });
    return { installed: importedKeys(installed), standby: importedKeys(standby) };
}

describe('page values in a handover', () => {
    it('asks every exporter for them', async () => {
        const asked: InternalServiceRequest[] = [];
        await exportAccountRecords(port(asked), null);
        assert.equal((asked[0] as { ExportAccountRecords: { with_page_values: boolean } }).ExportAccountRecords.with_page_values, true);
    });

    // Control: make importAccountRecords always send `given` → the older agent is sent PageValues.
    it('gives them to an installed agent that takes them, and leaves them out for one that predates them', async () => {
        assert.deepEqual((await handedTo('takes-page-values')).installed, ['Identity', 'PageValues']);
        assert.deepEqual((await handedTo('predates-page-values')).installed, ['Identity']);
    });

    // Control: pass 'predates-page-values' for the standby in mirrorInstalledAgent → this fails.
    it('always mirrors them into the standby, which is this page\'s own build', async () => {
        const standby: InternalServiceRequest[] = [];
        await mirrorInstalledAgent(port([]), port(standby), 15_000n);
        assert.deepEqual(importedKeys(standby), ['Identity', 'PageValues']);
        assert.deepEqual((await handedTo('predates-page-values')).standby, ['Identity', 'PageValues']);
    });

    it('leaves the records it was given as they were', async () => {
        await importAccountRecords(port([]), RECORDS, 'FollowLease', 'predates-page-values');
        assert.equal(RECORDS.records.length, 2);
    });
});

/**
 * The handover sequence over scripted ports: the order of the steps, the requests each makes,
 * and a refusal reaching the page as a typed error. The agents' own rules are tested in Rust
 * (kernel/handover) and end to end by the in-page agent's e2e.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handOverToInstalledAgent, HandoverRefusedError, leaseLapsesInMs, mirrorInstalledAgent, type HandoverPort } from './handover.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { WriterLease } from '../types/WriterLease.js';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 10_000n };
const RECORDS = { lease: LEASE, records: [{ key: 'Identity' as const, generation: { lease: 1n, seq: 1n }, bytes: new Uint8Array([1]) }] };

function port(name: string, log: string[], answer: (r: InternalServiceRequest) => InternalServiceResponse): HandoverPort {
    return {
        async request(request) {
            log.push(`${name} ${Object.keys(request)[0]}`);
            return answer(request);
        },
    };
}

const exported = (): InternalServiceResponse => ({ AccountRecordsExported: { cid: 0n, records: RECORDS, request_id: null } });
const imported = (): InternalServiceResponse => ({ AccountRecordsImported: { cid: 0n, lease: LEASE, written: ['Identity'], request_id: null } });
const byKind = (r: InternalServiceRequest): InternalServiceResponse => ('ExportAccountRecords' in r ? exported() : imported());

describe('handover', () => {
    it('takes the in-page records before ending it, then imports, then mirrors into a standby', async () => {
        const log: string[] = [];
        const done = await handOverToInstalledAgent({
            inPage: port('in-page', log, byKind),
            endInPage: async () => { log.push('end in-page'); },
            bindInstalled: async () => port('installed', log, byKind),
            installedPageValues: async () => 'takes-page-values',
            startStandby: async () => port('standby', log, byKind),
            leaseTtlMs: 15_000n,
        });
        assert.deepEqual(log, [
            'in-page ExportAccountRecords', 'end in-page', 'installed ImportAccountRecords',
            'installed ExportAccountRecords', 'standby ImportAccountRecords',
        ]);
        assert.deepEqual(done.lease, LEASE);
        assert.deepEqual(done.written, ['Identity']);
    });

    it('asks the installed agent to take the lease, the standby to follow it, and renews on mirror', async () => {
        const asked: InternalServiceRequest[] = [];
        const record = (r: InternalServiceRequest) => { asked.push(r); return byKind(r); };
        await mirrorInstalledAgent(port('installed', [], record), port('standby', [], record), 15_000n);
        assert.deepEqual((asked[0] as { ExportAccountRecords: { renew_lease_for_ms: bigint } }).ExportAccountRecords.renew_lease_for_ms, 15_000n);
        assert.equal((asked[1] as { ImportAccountRecords: { lease: unknown } }).ImportAccountRecords.lease, 'FollowLease');
    });

    it('has an install from before handover take the lease before the standby follows it', async () => {
        const log: string[] = [];
        let leased = false;
        const installed = port('installed', log, (r) => {
            if ('ImportAccountRecords' in r) {
                assert.deepEqual(r.ImportAccountRecords.records, { lease: null, records: [] });
                assert.deepEqual(r.ImportAccountRecords.lease, { TakeLease: { ttl_ms: 15_000n } });
                leased = true;
                return imported();
            }
            // The WASM client renders Rust's None as undefined.
            const lease = leased ? LEASE : (undefined as unknown as null);
            return { AccountRecordsExported: { cid: 0n, records: { ...RECORDS, lease }, request_id: null } };
        });
        const lease = await mirrorInstalledAgent(installed, port('standby', log, byKind), 15_000n);
        assert.deepEqual(log, [
            'installed ExportAccountRecords', 'installed ImportAccountRecords',
            'installed ExportAccountRecords', 'standby ImportAccountRecords',
        ]);
        assert.deepEqual(lease, LEASE);
    });

    it('turns a refusal into HandoverRefusedError carrying its reason', async () => {
        const refusing = port('standby', [], () => ({
            HandoverFailure: { cid: 0n, reason: 'TwoWriters', message: 'two writers', request_id: null },
        }));
        await assert.rejects(
            mirrorInstalledAgent(port('installed', [], byKind), refusing, 1n),
            (err: unknown) => err instanceof HandoverRefusedError && err.reason === 'TwoWriters',
        );
    });

    it('says how long until the installed agent lapses, and nothing for the in-page agent', () => {
        assert.equal(leaseLapsesInMs(LEASE, 4_000), 6_000);
        assert.equal(leaseLapsesInMs(LEASE, 20_000), 0);
        assert.equal(leaseLapsesInMs({ ...LEASE, holder: 'InPageAgent' }, 0), 0);
        assert.equal(leaseLapsesInMs(null, 0), 0);
    });
});

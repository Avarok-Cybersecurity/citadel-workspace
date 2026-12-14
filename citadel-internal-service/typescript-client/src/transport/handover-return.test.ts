/**
 * What a page asks of the two agents when it opens on the installed one, over scripted ports. The
 * agents' own rules are tested in Rust, and the whole return end to end by the in-page agent's e2e.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bringAccountsBack, goOnWithoutTheBrowsers } from './handover-return.js';
import { HandoverRefusedError, type HandoverPort } from './handover.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { WriterLease } from '../types/WriterLease.js';

const lease = (holder: WriterLease['holder']): WriterLease => ({ holder, generation: 4n, expires_at_ms: 10_000n });
const RECORDS = [{ key: 'Identity' as const, generation: { lease: 4n, seq: 1n }, bytes: new Uint8Array([1]) }];

function agents(held: WriterLease | null | undefined, refuses = false) {
    const asked: string[] = [];
    const imports: unknown[] = [];
    const port = (name: string): HandoverPort => ({
        async request(r: InternalServiceRequest): Promise<InternalServiceResponse> {
            asked.push(`${name} ${Object.keys(r)[0]}`);
            if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: held as WriterLease | null, request_id: null } };
            if ('ExportAccountRecords' in r) {
                assert.equal(r.ExportAccountRecords.renew_lease_for_ms, null, 'they are given, not lent');
                return { AccountRecordsExported: { cid: 0n, records: { lease: held as WriterLease, records: RECORDS }, request_id: null } };
            }
            if ('ImportAccountRecords' in r) {
                imports.push(r.ImportAccountRecords);
                if (refuses) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'no room', request_id: null } };
                return { AccountRecordsImported: { cid: 0n, lease: lease('InstalledAgent'), written: ['Identity'], request_id: null } };
            }
            throw new Error(`unscripted ${Object.keys(r)[0]}`);
        },
    });
    return { asked, imports, standby: port('standby'), installed: port('installed') };
}

describe('a page that opens on the installed agent', () => {
    it('gives it what the browser had, before anything else', async () => {
        const a = agents(lease('InPageAgent'));
        assert.deepEqual(await bringAccountsBack(a.standby, a.installed, 15_000n, async () => 'takes-page-values'), { kind: 'given-back', lease: lease('InstalledAgent'), written: ['Identity'] });
        assert.deepEqual(a.asked, ['standby GetWriterLease', 'standby ExportAccountRecords', 'installed ImportAccountRecords']);
        const [{ records, lease: intent }] = a.imports as [{ records: unknown; lease: unknown }];
        assert.deepEqual(records, { lease: lease('InPageAgent'), records: RECORDS });
        assert.deepEqual(intent, { TakeLease: { ttl_ms: 15_000n } });
    });

    it('copies nothing over what the installed agent wrote last, or where the browser never had an account', async () => {
        const its = agents(lease('InstalledAgent'));
        assert.deepEqual(await bringAccountsBack(its.standby, its.installed, 15_000n, async () => 'takes-page-values'), { kind: 'already-there', lease: lease('InstalledAgent') });
        // The WASM client renders Rust's None as undefined.
        const none = agents(undefined);
        assert.deepEqual(await bringAccountsBack(none.standby, none.installed, 15_000n, async () => 'takes-page-values'), { kind: 'never-here' });
        for (const a of [its, none]) assert.deepEqual(a.asked, ['standby GetWriterLease']);
    });

    it('says why when the installed agent does not take them', async () => {
        const a = agents(lease('InPageAgent'), true);
        await assert.rejects(bringAccountsBack(a.standby, a.installed, 15_000n, async () => 'takes-page-values'), (e: unknown) => e instanceof HandoverRefusedError && e.reason === 'Store');
    });

    it('has the installed agent go on by itself, as the writer after the browser’s, where that cannot be read', async () => {
        const a = agents(lease('InPageAgent'));
        assert.deepEqual(await goOnWithoutTheBrowsers(a.installed, 15_000n), lease('InstalledAgent'));
        assert.deepEqual(a.asked, ['installed ImportAccountRecords']);
        const [{ records, lease: intent }] = a.imports as [{ records: unknown; lease: unknown }];
        // The other agent's lease, at no generation: nothing is written, and the numbers it used are passed.
        assert.deepEqual(records, { lease: { holder: 'InPageAgent', generation: 0n, expires_at_ms: 0n }, records: [] });
        assert.deepEqual(intent, { TakeLease: { ttl_ms: 15_000n } });
    });
});

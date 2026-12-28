/**
 * Showing the installed agent the browser's accounts, over scripted ports: before the first
 * records move on each connection, once, and never in the way of them. What a signature is worth
 * is the agent's, tested in Rust (kernel/account_proof).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { showingAccounts } from './account-proof.js';
import { exportAccountRecords, writerLease, type HandoverPort } from './handover.js';
import type { AccountProofAnswer } from '../types/AccountProofAnswer.js';
import type { AccountProofChallenge } from '../types/AccountProofChallenge.js';
import type { AccountProofStep } from '../types/AccountProofStep.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { WriterLease } from '../types/WriterLease.js';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 10_000n };
const CHALLENGE: AccountProofChallenge = { run: new Uint8Array([1]), number: new Uint8Array([2]), connection: 'c' };
const SIGNED = [{ cid: 7n, signature: new Uint8Array([3]) }];

function port(name: string, log: unknown[], answers: (step: AccountProofStep) => AccountProofAnswer): HandoverPort {
    return {
        async request(request): Promise<InternalServiceResponse> {
            if ('AccountProof' in request) {
                log.push([name, request.AccountProof.step]);
                return { AccountProof: { cid: 0n, request_id: request.AccountProof.request_id, answer: answers(request.AccountProof.step) } };
            }
            log.push([name, Object.keys(request)[0]]);
            if ('GetWriterLease' in request) return { WriterLeaseState: { cid: 0n, lease: LEASE, request_id: null } };
            return { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: [] }, request_id: null } };
        },
    };
}
const checks = (step: AccountProofStep): AccountProofAnswer => (step === 'Ask' ? { Challenge: CHALLENGE } : { Proved: { cids: [7n] } });
const PROOF = [['installed', 'Ask'], ['own', { Sign: CHALLENGE }], ['installed', { Show: SIGNED }]];
const EXPORT = ['installed', 'ExportAccountRecords'];

describe('showing the accounts of this browser', () => {
    it('comes before the first records on each connection, once', async () => {
        const log: unknown[] = [];
        let on = {};
        const shown = showingAccounts(port('own', log, () => ({ Signed: SIGNED })), { connection: async () => on, notShown: (why) => { throw why; } })(port('installed', log, checks));
        await exportAccountRecords(shown, 1n);
        await exportAccountRecords(shown, 1n);
        assert.deepEqual(log.splice(0), [...PROOF, EXPORT, EXPORT]);
        on = {};
        await exportAccountRecords(shown, 1n);
        assert.deepEqual(log, [...PROOF, EXPORT]);
    });

    it('is asked of nobody for anything else, nor of an agent that takes no proofs', async () => {
        const log: unknown[] = [];
        const own = port('own', log, () => ({ Signed: SIGNED }));
        await writerLease(showingAccounts(own, { connection: async () => ({}), notShown: () => undefined })(port('installed', log, checks)));
        await exportAccountRecords(showingAccounts(own, { connection: async () => null, notShown: () => undefined })(port('installed', log, checks)), 1n);
        assert.deepEqual(log, [['installed', 'GetWriterLease'], EXPORT]);
    });

    it('shows nothing where the browser has no account', async () => {
        const log: unknown[] = [];
        await exportAccountRecords(showingAccounts(port('own', log, () => ({ Signed: [] })), { connection: async () => log, notShown: (why) => { throw why; } })(port('installed', log, checks)), 1n);
        assert.deepEqual(log, [...PROOF.slice(0, 2), EXPORT]);
    });

    it('goes on when any step fails, and says which', async () => {
        const failing: ((step: AccountProofStep, who: string) => AccountProofAnswer)[] = [
            (step, who) => (who === 'installed' && step === 'Ask' ? { Failed: 'no number' } : checks(step)),
            (step, who) => (who === 'own' ? { Failed: 'no key' } : checks(step)),
            (step, who) => (who === 'own' ? { Signed: SIGNED } : step === 'Ask' ? { Challenge: CHALLENGE } : { Failed: 'too late' }),
        ];
        const said: string[] = [];
        for (const answers of failing) {
            const log: unknown[] = [];
            const shown = showingAccounts(port('own', log, (s) => answers(s, 'own')), { connection: async () => log, notShown: (why) => said.push(String(why)) })(port('installed', log, (s) => answers(s, 'installed')));
            await exportAccountRecords(shown, 1n);
            assert.deepEqual(log.at(-1), EXPORT);
        }
        assert.deepEqual(said, ['Error: no number', 'Error: no key', 'Error: too late']);
    });
});

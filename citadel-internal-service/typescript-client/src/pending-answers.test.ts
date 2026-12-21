/**
 * A request is settled by its own answer only. The answers here are the agent's own wire
 * shapes; nothing is mocked, because PendingAnswers does no I/O.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PendingAnswers } from './pending-answers.js';
import type { InternalServiceResponse } from './types/InternalServiceResponse';
import type { ConnectSuccess } from './types/ConnectSuccess';

// Long enough never to fire in a passing test; a hang fails the run instead of a wrong settle.
const NEVER_MS = 60_000;
const CONNECT = { succeeds: ['ConnectSuccess'], fails: ['ConnectFailure', 'SessionAlreadyActive'] } as const;

const success = (request_id: string | null, cid: bigint): InternalServiceResponse =>
    ({ ConnectSuccess: { cid, request_id } }) as InternalServiceResponse;
const failure = (request_id: string, message: string): InternalServiceResponse =>
    ({ ConnectFailure: { cid: 0n, message, request_id } }) as InternalServiceResponse;

const settledYet = async (p: Promise<unknown>): Promise<boolean> =>
    Promise.race([p.then(() => true, () => true), new Promise<boolean>((r) => setImmediate(() => r(false)))]);

describe('PendingAnswers', () => {
    it('a stale or unrelated ConnectSuccess does not settle a pending connect', async () => {
        const pending = new PendingAnswers();
        const mine = pending.wait<ConnectSuccess>('mine', CONNECT.succeeds, CONNECT.fails, NEVER_MS);
        pending.settle(success('an-earlier-attempt', 1n));
        pending.settle(success(null, 2n));
        assert.equal(await settledYet(mine), false, 'settled by an answer to another request');
        pending.settle(success('mine', 3n));
        assert.equal((await mine).cid, 3n);
    });

    it('two concurrent connects each get their own answer', async () => {
        const pending = new PendingAnswers();
        const a = pending.wait<ConnectSuccess>('a', CONNECT.succeeds, CONNECT.fails, NEVER_MS);
        const b = pending.wait<ConnectSuccess>('b', CONNECT.succeeds, CONNECT.fails, NEVER_MS);
        pending.settle(success('b', 20n));
        pending.settle(success('a', 10n));
        assert.deepEqual([(await a).cid, (await b).cid], [10n, 20n]);
    });

    it("a ConnectFailure for the request rejects it with the agent's message", async () => {
        const pending = new PendingAnswers();
        // The other request waits first, so a match by kind alone would reject it instead.
        const other = pending.wait<ConnectSuccess>('other', CONNECT.succeeds, CONNECT.fails, NEVER_MS);
        const mine = pending.wait<ConnectSuccess>('mine', CONNECT.succeeds, CONNECT.fails, NEVER_MS);
        pending.settle(failure('mine', 'Invalid username or password'));
        await assert.rejects(mine, /Invalid username or password/);
        assert.equal(await settledYet(other), false, "another request's failure settled this one");
        pending.cancelAll(new Error('closed'));
        await assert.rejects(other, /closed/);
    });
});

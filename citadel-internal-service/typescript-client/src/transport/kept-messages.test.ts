/**
 * Carrying a browser's conversations to the installed agent, over two scripted agents. Their own
 * rules are tested in Rust (kernel/kept_messages) and end to end by the in-page agent's e2e.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keptConversations, moveKeptMessages, type KeptMessagesMoved } from './kept-messages.js';
import type { HandoverPort } from './handover.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { KeptConversation } from '../types/KeptConversation.js';
import type { KeptMessagesAnswer } from '../types/KeptMessagesAnswer.js';
import type { KeptMessagesStep } from '../types/KeptMessagesStep.js';
import type { KeptRecord } from '../types/KeptRecord.js';

const record = (name: string): KeptRecord => ({ name, value: new Uint8Array([name.length]) });
const digestOf = (records: readonly KeptRecord[]): Uint8Array => new Uint8Array([records.length, records.reduce((a, r) => a + r.name.length, 0)]);
const PER_ANSWER = 2;

function agent(log: string[], name: string, answer: (step: KeptMessagesStep) => KeptMessagesAnswer): HandoverPort {
    return {
        async request(request: InternalServiceRequest) {
            if (!('KeptMessages' in request)) throw new Error('only conversations are asked about here');
            const { step, request_id } = request.KeptMessages;
            log.push(`${name} ${typeof step === 'string' ? step : Object.keys(step)[0]}`);
            return { KeptMessages: { cid: 0n, request_id, answer: answer(step) } };
        },
    };
}

/** A browser with conversations by peer, and an agent that takes them unless `refuse` says otherwise. */
function pair(kept: Map<bigint, KeptRecord[]>, refuse: (peer: bigint) => KeptMessagesAnswer | null = () => null) {
    const log: string[] = [];
    const taken = new Map<bigint, KeptRecord[]>();
    const recordsOf = ({ peer_cid }: KeptConversation): KeptRecord[] => kept.get(peer_cid) ?? assert.fail(`no ${peer_cid} here`);
    const standby = agent(log, 'standby', (step) => {
        if (step === 'List') return { Conversations: [...kept.keys()].map((peer_cid) => ({ cid: 7n, peer_cid })) };
        if ('Read' in step) {
            const all = recordsOf(step.Read.conversation);
            const records = all.slice(step.Read.from, step.Read.from + PER_ANSWER);
            const last = step.Read.from + records.length === all.length;
            return { Records: { records, sha256: last ? digestOf(all) : (undefined as unknown as null) } };
        }
        if ('Remove' in step) {
            const { conversation, sha256 } = step.Remove;
            if (digestOf(recordsOf(conversation)).join() !== sha256.join()) return { Failed: 'it changed since' };
            kept.delete(conversation.peer_cid);
            return 'Removed';
        }
        return { Failed: 'the standby takes nothing' };
    });
    const installed = agent(log, 'installed', (step) => {
        if (typeof step === 'string' || !('Take' in step)) return { Failed: 'the agent gives nothing' };
        const { conversation, from, records, sha256 } = step.Take;
        const refused = refuse(conversation.peer_cid);
        if (refused !== null) return refused;
        const before = from === 0 ? [] : taken.get(conversation.peer_cid) ?? [];
        assert.equal(before.length, from, 'the records come in order');
        const now = [...before, ...records];
        taken.set(conversation.peer_cid, now);
        assert.notEqual(sha256, undefined);
        if (sha256 === null) return { Taken: 'More' };
        assert.deepEqual(sha256, digestOf(now));
        return { Taken: { Merged: { sha256 } } };
    });
    const move = (stopped: () => boolean = () => false, mirror: () => Promise<unknown> = async () => { log.push('mirror'); }): Promise<KeptMessagesMoved> =>
        moveKeptMessages({ standby, installed, mirror, stopped });
    return { log, taken, move, standby };
}

const LONG = ['metadata', 'changes', '0', '1', '2'].map(record);
const SHORT = ['metadata', 'changes'].map(record);

describe('moving kept conversations', () => {
    it('carries each whole and removes none before the mirror has told the browser who holds it', async () => {
        const kept = new Map([[1n, LONG], [2n, SHORT]]);
        const { log, taken, move } = pair(kept);
        const { moved, left } = await move();
        assert.deepEqual(moved.map((c) => c.peer_cid), [1n, 2n]);
        assert.deepEqual(left, []);
        assert.deepEqual(taken, new Map([[1n, LONG], [2n, SHORT]]));
        assert.equal(kept.size, 0);
        assert.deepEqual(log, [
            'standby List', 'standby Read', 'installed Take', 'standby Read', 'installed Take', 'standby Read', 'installed Take',
            'standby Read', 'installed Take', 'mirror', 'standby Remove', 'standby Remove',
        ]);
    });

    it('asks for nothing but the list when there is nothing new', async () => {
        const { log, move } = pair(new Map());
        assert.deepEqual(await move(), { moved: [], left: [] });
        assert.deepEqual(log, ['standby List']);
    });

    it('leaves one the agent does not take, says why, and goes on with the next', async () => {
        const kept = new Map([[1n, SHORT], [2n, SHORT], [3n, SHORT]]);
        const { move } = pair(kept, (peer) => {
            if (peer === 1n) return { Failed: 'the disk is full' };
            return peer === 2n ? { Taken: 'Unknown' } : null;
        });
        const { moved, left } = await move();
        assert.deepEqual(moved.map((c) => c.peer_cid), [3n]);
        assert.deepEqual(left.map((l) => l.why), ['the disk is full', 'the installed agent does not have this account']);
        assert.deepEqual([...kept.keys()], [1n, 2n]);
    });

    it('removes nothing when the mirror fails', async () => {
        const kept = new Map([[1n, SHORT]]);
        const { move } = pair(kept);
        await assert.rejects(move(() => false, () => Promise.reject(new Error('the agent went away'))), /the agent went away/);
        assert.equal(kept.size, 1);
    });

    it('keeps one that changed since it was taken', async () => {
        const kept = new Map([[1n, SHORT]]);
        const { move } = pair(kept);
        const { moved, left } = await move(() => false, async () => { kept.set(1n, LONG); });
        assert.deepEqual([moved.length, left.length, kept.size], [0, 1, 1]);
        assert.match(left[0]?.why ?? '', /still here too: it changed since/);
    });

    it('stops between conversations when the page leaves the agent', async () => {
        const kept = new Map([[1n, SHORT], [2n, SHORT]]);
        const { move, log } = pair(kept);
        const { moved, left } = await move(() => log.includes('installed Take'));
        assert.deepEqual(moved.map((c) => c.peer_cid), [1n]);
        assert.deepEqual(left.map((l) => l.conversation.peer_cid), [2n]);
    });

    it('says which conversations the browser still has', async () => {
        const { standby } = pair(new Map([[2n, SHORT]]));
        assert.deepEqual(await keptConversations(standby), [{ cid: 7n, peer_cid: 2n }]);
    });
});

/**
 * Carrying a browser's files to the installed agent, over two scripted agents that keep files
 * in memory. Their own rules are tested in Rust (kernel/kept_files) and end to end by the
 * in-page agent's e2e.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { moveKeptFiles, type KeptFilesMoved } from './kept-files.js';
import type { HandoverPort } from './handover.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { KeptFile } from '../types/KeptFile.js';
import type { KeptFilesAnswer } from '../types/KeptFilesAnswer.js';
import type { KeptFilesStep } from '../types/KeptFilesStep.js';

const nameOf = (file: Pick<KeptFile, 'name'>): string => JSON.stringify(file.name, (_, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
const digestOf = (bytes: Uint8Array): Uint8Array => new Uint8Array([bytes.length % 251, bytes.reduce((a, b) => (a * 31 + b) % 251, 7)]);

function agent(log: string[], name: string, answer: (step: KeptFilesStep) => KeptFilesAnswer): HandoverPort {
    return {
        async request(request: InternalServiceRequest) {
            if (!('KeptFiles' in request)) throw new Error('only files are asked about here');
            const { step, request_id } = request.KeptFiles;
            log.push(`${name} ${typeof step === 'string' ? step : Object.keys(step)[0]}`);
            return { KeptFiles: { cid: 0n, request_id, answer: answer(step) } };
        },
    };
}

function kept(entry: string, size: number): KeptFile {
    // As the WASM client gives it: Rust's `None` is `undefined` there.
    const none = undefined as unknown as null;
    return { name: { Received: { cid: 7n, entry } }, file_name: `${entry}.bin`, size: BigInt(size), stored_at_ms: none, record: none };
}

/** A browser with `files`, and an agent that takes them unless `refuse` says otherwise. */
function pair(files: Map<string, Uint8Array>, refuse: (entry: string) => KeptFilesAnswer | null = () => null) {
    const log: string[] = [];
    const taken = new Map<string, Uint8Array>();
    const listed = [...files].map(([entry, bytes]) => kept(entry, bytes.length));
    const bytesOf = (file: Pick<KeptFile, 'name'>): Uint8Array => {
        const found = listed.find((f) => nameOf(f) === nameOf(file));
        return files.get((found?.name as { Received: { entry: string } }).Received.entry) ?? assert.fail(`no ${nameOf(file)} here`);
    };
    const standby = agent(log, 'standby', (step) => {
        if (step === 'List') return { Files: listed.filter((f) => files.has((f.name as { Received: { entry: string } }).Received.entry)) };
        if ('Read' in step) {
            const bytes = bytesOf(step.Read);
            const from = Number(step.Read.offset);
            const data = bytes.slice(from, from + step.Read.max_len);
            return { Chunk: { total_size: BigInt(bytes.length), data, sha256: from === 0 ? digestOf(bytes) : (undefined as unknown as null) } };
        }
        if ('Remove' in step) {
            files.delete((step.Remove.name as { Received: { entry: string } }).Received.entry);
            return 'Removed';
        }
        return { Failed: 'the standby takes nothing' };
    });
    const installed = agent(log, 'installed', (step) => {
        if (typeof step === 'string' || !('Take' in step)) return { Failed: 'the agent gives nothing' };
        const { file, offset, data, sha256 } = step.Take;
        const { entry } = (file.name as { Received: { entry: string } }).Received;
        const refused = refuse(entry);
        if (refused !== null) return refused;
        assert.equal(sha256 === null, offset !== 0n, 'the digest comes beside the first bytes, and null after');
        assert.deepEqual([file.stored_at_ms, file.record], [null, null]);
        const before = offset === 0n ? new Uint8Array() : taken.get(entry) ?? new Uint8Array();
        assert.equal(BigInt(before.length), offset, 'the bytes come in order');
        const now = new Uint8Array([...before, ...data]);
        taken.set(entry, now);
        if (BigInt(now.length) < file.size) return { Taken: 'More' };
        return { Taken: { Settled: { Copied: { sha256: digestOf(now) } } } };
    });
    const move = (stopped: () => boolean = () => false, mirror: () => Promise<unknown> = async () => { log.push('mirror'); }): Promise<KeptFilesMoved> =>
        moveKeptFiles({ standby, installed, mirror, stopped });
    return { log, taken, move };
}

describe('moving kept files', () => {
    it('carries each file whole and removes none before the mirror has told the browser', async () => {
        const big = new Uint8Array(1024 * 1024 + 5).map((_, i) => i % 250);
        const files = new Map([['big', big], ['empty', new Uint8Array()]]);
        const { log, taken, move } = pair(files);
        const { moved, left } = await move();
        assert.deepEqual([moved.length, left], [2, []]);
        assert.deepEqual(taken.get('big'), big);
        assert.deepEqual(taken.get('empty'), new Uint8Array());
        assert.equal(files.size, 0);
        assert.deepEqual(log, [
            'standby List', 'standby Read', 'installed Take', 'standby Read', 'installed Take',
            'standby Read', 'installed Take', 'mirror', 'standby Remove', 'standby Remove',
        ]);
    });

    it('asks for nothing but the list when there is nothing to move', async () => {
        const { log, move } = pair(new Map());
        assert.deepEqual(await move(), { moved: [], left: [] });
        assert.deepEqual(log, ['standby List']);
    });

    it('leaves a file the agent does not take, says why, and goes on with the next', async () => {
        const files = new Map([['full', new Uint8Array([1])], ['unknown', new Uint8Array([2])], ['fine', new Uint8Array([3])]]);
        const { move } = pair(files, (entry) => {
            if (entry === 'full') return { Failed: 'the disk is full' };
            return entry === 'unknown' ? { Taken: 'Unknown' } : null;
        });
        const { moved, left } = await move();
        assert.deepEqual(moved.map((f) => f.file_name), ['fine.bin']);
        assert.deepEqual(left.map((l) => l.why), ['the disk is full', 'no account of the installed agent knows this file']);
        assert.deepEqual([...files.keys()], ['full', 'unknown']);
    });

    it('removes nothing when the mirror fails', async () => {
        const files = new Map([['a', new Uint8Array([1])]]);
        const { move } = pair(files);
        await assert.rejects(move(() => false, () => Promise.reject(new Error('the agent went away'))), /the agent went away/);
        assert.equal(files.size, 1);
    });

    it('stops between files when the page leaves the agent', async () => {
        const files = new Map([['a', new Uint8Array([1])], ['b', new Uint8Array([2])]]);
        const { taken, move } = pair(files);
        const { moved, left } = await move(() => taken.size === 1);
        assert.deepEqual([moved.length, left.length], [1, 1]);
        assert.deepEqual([...files.keys()], ['b']);
    });
});

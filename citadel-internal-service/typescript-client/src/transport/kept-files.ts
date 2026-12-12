/**
 * Moving the files this browser kept while its in-page agent was in use to the installed agent
 * (citadel-internal-service docs/AGENT-HANDOVER.md, "Files"), once the accounts have moved.
 *
 * Each file is copied, read back and recorded at the installed agent; the standby's ledger then
 * follows by a mirror; and only then is the browser's copy removed. Cut short at any point, at
 * least one good copy is left, and the next call goes on from there. What a file is, and whether
 * it was moved, is the agents' to say: this only carries bytes.
 */
import type { KeptFile } from '../types/KeptFile.js';
import type { KeptFileSettled } from '../types/KeptFileSettled.js';
import type { KeptFilesAnswer } from '../types/KeptFilesAnswer.js';
import type { KeptFilesStep } from '../types/KeptFilesStep.js';
import type { KeptFileTaken } from '../types/KeptFileTaken.js';
import type { HandoverPort } from './handover.js';

/** The most one read may ask an agent for (its `MAX_READ_CHUNK_BYTES`). */
const CHUNK_BYTES = 1024 * 1024;

export interface KeptFilesMove {
    /** The in-page agent's standby, over the store the files are in. */
    readonly standby: HandoverPort;
    readonly installed: HandoverPort;
    /** Brings the installed agent's records to the standby (`mirrorInstalledAgent`). */
    mirror(): Promise<unknown>;
    /** Whether to stop after the file in hand: the page is leaving the installed agent. */
    stopped(): boolean;
}

export interface KeptFileLeft {
    readonly file: KeptFile;
    readonly why: string;
}

export interface KeptFilesMoved {
    readonly moved: readonly KeptFile[];
    /** Files still in this browser, and why; the next move tries them again. */
    readonly left: readonly KeptFileLeft[];
}

/** What a step can be answered with, besides a bare word. */
type Told = Extract<KeptFilesAnswer, object> extends infer A ? (A extends unknown ? keyof A : never) : never;

/** `step`'s answer of the kind `kind`; throws what the agent said instead. */
async function ask(port: HandoverPort, step: KeptFilesStep): Promise<KeptFilesAnswer> {
    const response = await port.request({ KeptFiles: { request_id: crypto.randomUUID(), step } });
    if (!('KeptFiles' in response)) throw new Error(`expected KeptFiles, got ${Object.keys(response).join(',')}`);
    const { answer } = response.KeptFiles;
    if (typeof answer === 'object' && 'Failed' in answer) throw new Error(answer.Failed);
    return answer;
}

function of<K extends Told>(answer: KeptFilesAnswer, kind: K): Extract<KeptFilesAnswer, Record<K, unknown>>[K] {
    if (typeof answer !== 'object' || !(kind in answer)) throw new Error(`expected ${kind}, got ${JSON.stringify(Object.keys(answer))}`);
    return (answer as Extract<KeptFilesAnswer, Record<K, unknown>>)[kind];
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Carries `file` across; what the installed agent made of it. */
async function carry(file: KeptFile, { standby, installed }: KeptFilesMove): Promise<KeptFileTaken> {
    let offset = 0n;
    for (;;) {
        const chunk = of(await ask(standby, { Read: { name: file.name, offset, max_len: CHUNK_BYTES } }), 'Chunk');
        // The WASM client renders Rust's `None` as `undefined`; the request wants `null`.
        const sha256 = chunk.sha256 ?? null;
        const taken = of(await ask(installed, { Take: { file, offset, data: chunk.data, sha256 } }), 'Taken');
        if (taken !== 'More') return taken;
        if (chunk.data.length === 0) throw new Error('this browser gave no more of the file before its end');
        offset += BigInt(chunk.data.length);
    }
}

/** Moves every file the standby has, one after the other. Rejects only when it cannot be asked. */
export async function moveKeptFiles(move: KeptFilesMove): Promise<KeptFilesMoved> {
    const files = of(await ask(move.standby, 'List'), 'Files');
    const left: KeptFileLeft[] = [];
    const settled: { file: KeptFile; because: KeptFileSettled }[] = [];
    for (const listed of files) {
        const file: KeptFile = { ...listed, stored_at_ms: listed.stored_at_ms ?? null, record: listed.record ?? null };
        if (move.stopped()) {
            left.push({ file, why: 'the page left the installed agent' });
            continue;
        }
        try {
            const taken = await carry(file, move);
            if (typeof taken === 'object') settled.push({ file, because: taken.Settled });
            else left.push({ file, why: 'no account of the installed agent knows this file' });
        } catch (error) {
            left.push({ file, why: reason(error) });
        }
    }
    if (settled.length === 0) return { moved: [], left };
    await move.mirror();
    const moved: KeptFile[] = [];
    for (const { file, because } of settled) {
        try {
            await ask(move.standby, { Remove: { name: file.name, because } });
            moved.push(file);
        } catch (error) {
            left.push({ file, why: `it is with the installed agent, and still here too: ${reason(error)}` });
        }
    }
    return { moved, left };
}

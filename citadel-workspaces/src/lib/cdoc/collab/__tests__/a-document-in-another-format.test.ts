/**
 * Documents written in another cdoc-crdt format. Format 3 orders concurrent typing at one place
 * so each person's run stays whole; a format 2 document (a log, or this device's copy) upgrades
 * in place with nothing in it moving, and is written in format 3 from then on. A document from
 * a newer Citadel is never edited here: the page says to update instead of opening it.
 *
 * fixtures/format2 holds real format 2 bytes, written by the engine vendored before format 3
 * (citadel-docs 42e934c) through realReplicas: Bob typed "hello" (hello.snapshot); then Bob
 * typed "X" after it (x.update) while Alice, whose client id is lower, typed "Z" at the same
 * place (z.update); merged.snapshot is both. Format 2 orders by client id, so the text is
 * "helloZX"; format 3's rule alone would give "helloXZ" (Bob continues his own text).
 * Real replicas over the vendored engine; no stand-in for the CRDT.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { EditorOpener } from '../../editor/controller';
import type { EditorSession } from '../../editor/editor-session';
import type { CachedDocument, DocumentCache, DocumentSessionPorts } from '../ports';
import { CDOC_CRDT_DOC_VERSION } from '../relay-limits';
import { R1_COLLABORATION, replicaKeeper, type Keeper } from '../replica-keeper';
import type { DocumentSessionError } from '../session-errors';
import { ALICE, BOB, NODE, converged, newKernel, openTab, pacingFor, type Tab } from './doubles/harness';
import { memoryDevice } from './doubles/memory-device';
import { apartSnapshotDiff, realReplicas, snapshotText, typeInto } from './doubles/real-replicas';
import type { ScriptedKernel } from './doubles/scripted-kernel';

type RealTab = Tab<EditorSession>;

const FORMAT_2: number = 2;
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'format2', name)));
/** The format byte of a cdoc-crdt header ("CDC", version, kind). */
const formatOf = (bytes: Uint8Array): number => bytes[3];

/** A log written by format 2 clients: the "hello" base, then the two concurrent updates in `order`. */
function format2Log(order: readonly string[]): ReturnType<typeof newKernel> {
  const made: ReturnType<typeof newKernel> = newKernel({});
  made.kernel.log.seedBase(fixture('hello.snapshot'), FORMAT_2);
  order.forEach((name: string, i: number): void => { made.kernel.log.append(fixture(name), FORMAT_2, ALICE, BigInt(i + 1)); });
  return made;
}

describe('a format 2 document', () => {
  it.each([[['x.update', 'z.update']], [['z.update', 'x.update']]])('opens from its log in its own order (%j)', async (order: readonly string[]) => {
    const { kernel, clock } = format2Log(order);
    const bob: RealTab = openTab(kernel, clock, BOB, {}, realReplicas(), null);
    await bob.session.open();
    await kernel.settle([bob.session]);
    expect(await snapshotText(bob.replica())).toContain('helloZX');
    expect(bob.problems).toEqual([]);
  });

  it('is written in format 3 from then on, and its readers stay in step', async () => {
    const { kernel, clock } = format2Log(['x.update', 'z.update']);
    const alice: RealTab = openTab(kernel, clock, ALICE, {}, realReplicas(), null);
    const bob: RealTab = openTab(kernel, clock, BOB, {}, realReplicas(), null);
    await alice.session.open();
    await bob.session.open();
    await kernel.settle([alice.session, bob.session]);
    await typeInto(bob.replica(), 'Q');
    await kernel.settle([alice.session, bob.session]);
    const appended: [number, number][] = kernel.sentOf('Append').map((r): [number, number] => [r.request.Append.doc_version, formatOf(r.request.Append.update)]);
    expect(appended).toEqual([[CDOC_CRDT_DOC_VERSION, CDOC_CRDT_DOC_VERSION]]);
    expect(await converged([alice, bob])).toBe(true);
    expect(await snapshotText(alice.replica())).toContain('helloZX');
    expect([...alice.problems, ...bob.problems]).toEqual([]);
  });

  it("opens from this device's copy, which is rewritten in format 3", async () => {
    const { kernel, clock } = format2Log(['x.update', 'z.update']);
    const saved: Map<string, CachedDocument> = new Map<string, CachedDocument>([[NODE, { docVersion: FORMAT_2, seq: 3n, snapshot: fixture('merged.snapshot') }]]);
    const cache: DocumentCache = memoryDevice({
      load: (nodeId: string): Promise<CachedDocument | null> => Promise.resolve(saved.get(nodeId) ?? null),
      save: (nodeId: string, document: CachedDocument): Promise<void> => { saved.set(nodeId, document); return Promise.resolve(); },
      forget: (nodeId: string): Promise<void> => { saved.delete(nodeId); return Promise.resolve(); },
    }).cache;
    const bob: RealTab = openTab(kernel, clock, BOB, {}, realReplicas(), cache);
    await bob.session.open();
    await kernel.settle([bob.session]);
    expect(bob.sources.map((s) => s.kind)).toEqual(['snapshot']);
    expect(await snapshotText(bob.replica())).toContain('helloZX');
    await typeInto(bob.replica(), 'Q');
    await kernel.settle([bob.session]);
    clock.advance(R1_COLLABORATION.baseAfterIdleMs);
    await kernel.settle([bob.session]);
    const copy: CachedDocument | undefined = saved.get(NODE);
    expect([copy?.docVersion, copy && formatOf(copy.snapshot)]).toEqual([CDOC_CRDT_DOC_VERSION, CDOC_CRDT_DOC_VERSION]);
    expect(bob.problems).toEqual([]);
  });
});

describe('a document from a newer Citadel', () => {
  it('is not edited here: the page says to update Citadel instead of showing the editor', async () => {
    const { kernel, clock }: { kernel: ScriptedKernel; clock: ReturnType<typeof newKernel>['clock'] } = format2Log([]);
    const ports = (open: EditorOpener): DocumentSessionPorts => ({ transport: kernel.connect(ALICE), clock, cache: null, openEditor: open, snapshotDiff: apartSnapshotDiff, identify: () => ({ name: 'Alice', color: '#4F46E5' }), pacing: pacingFor(kernel, clock) });
    const problems: DocumentSessionError[] = [];
    const failures: unknown[] = [];
    const keep: Keeper<EditorSession> = replicaKeeper<EditorSession>({ ...R1_COLLABORATION, nodeId: NODE, clientSeqBase: 1n << 32n }, ports, (p: DocumentSessionError): void => { problems.push(p); }, () => (): void => {});
    const shown: EditorSession[] = [];
    const stop: () => void = keep(realReplicas().open, (e: EditorSession): void => { shown.push(e); }, (e: unknown): void => { failures.push(e); });
    // The keeper hides its session, so this waits on what it shows; the kernel delivers as it goes.
    const settle = (): Promise<void> => kernel.settle([{ settled: (): Promise<void> => Promise.resolve() }]);
    await vi.waitFor(async (): Promise<void> => { await settle(); expect(shown).toHaveLength(1); });
    kernel.inject(ALICE, { DocumentUpdated: { node_id: NODE, seq: 2n, doc_version: CDOC_CRDT_DOC_VERSION + 1, update: new Uint8Array([1, 2, 3]), author_cid: BOB } });
    await vi.waitFor(async (): Promise<void> => { await settle(); expect(failures).toHaveLength(1); });
    expect(String(failures[0])).toMatch(/Update Citadel to open this document: update 2 is in document format 4, from a newer Citadel than this one \(format 3\)/);
    expect(problems).toEqual([]);
    stop();
  });
});

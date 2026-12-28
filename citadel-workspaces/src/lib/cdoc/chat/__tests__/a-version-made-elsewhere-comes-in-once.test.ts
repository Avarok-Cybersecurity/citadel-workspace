/**
 * A document changed in the browser while the installed agent was away, and changed in that agent
 * too: the agent keeps the browser's version beside its own, under the keys its handover writes
 * (kernel/handover/page_records.rs), and opening the document brings it in. Both texts are there,
 * once each; nothing of the version is removed before the merged document is stored.
 *
 * Real replicas on the real engine, the production keeper and store. The agent's LocalDB is the
 * fake behind its port; what the agent does (put the version beside) is `putBeside` here.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalDbPort } from '@/lib/host-ports/agent-local-db';
import { snapshotText, typeInto } from '../../collab/__tests__/doubles/real-replicas';
import { CHAT_SYNC } from '../chat-config';
import { describeChatProblem } from '../chat-problems';
import { newBrowser, openWindow, type Browser, type BrowserWindow, type OpenDocument } from './doubles/browser-windows';
import { ALICE, BLANK, BOB, modelJson } from './doubles/chat-pair';
import { FakeChannel } from './doubles/fake-channel';

const DOC: string = 'chat-doc-two-versions';
const at = (record: string): string => `cdoc-chat:${ALICE.toString()}:${DOC}#${record}`;

let browsers: Browser[] = [];
const device = (): Browser => { const b: Browser = newBrowser(); browsers.push(b); return b; };
afterEach((): void => { for (const b of browsers) b.shut(); browsers = []; });

interface Opened { readonly window: BrowserWindow; readonly doc: OpenDocument }

async function open(on: Browser): Promise<Opened> {
  const channel: FakeChannel = new FakeChannel();
  channel.up = false;
  const window: BrowserWindow = await openWindow(on, ALICE, null);
  return { window, doc: await window.open(DOC, channel.transport(ALICE, BOB), BLANK, CHAT_SYNC) };
}

async function write(on: Browser, text: string): Promise<void> {
  const { doc } = await open(on);
  await typeInto(doc.editor(), text);
  await doc.close();
}

/** The device's copy as one snapshot with nothing after it, as a fold leaves it. */
async function fold(on: Browser): Promise<void> {
  const { window, doc } = await open(on);
  const snapshot: Uint8Array = await doc.editor().snapshot();
  await doc.close();
  await window.store.saveBase(DOC, { docVersion: CHAT_SYNC.docVersion, snapshot });
  await db(on).delete(ALICE, at('pending'));
}

const db = (on: Browser): LocalDbPort => on.db.connection([ALICE]);
const read = async (on: Browser, record: string): Promise<Uint8Array | null> => (on.db.keys(ALICE).includes(at(record)) ? (await db(on).get(ALICE, at(record)))?.value ?? null : null);

/** What the agent's handover does with `theirs`: its version beside `here`'s, listed. */
async function putBeside(here: Browser, versions: readonly { readonly base: Uint8Array | null; readonly pending: Uint8Array | null }[]): Promise<string[]> {
  const digests: string[] = [];
  for (const { base, pending } of versions) {
    const digest: string = createHash('sha256').update(base ?? '').update(pending ?? '').digest('hex');
    if (base !== null) await db(here).set(ALICE, at(`beside-${digest}-base`), base);
    if (pending !== null) await db(here).set(ALICE, at(`beside-${digest}-pending`), pending);
    digests.push(digest);
  }
  await db(here).set(ALICE, at('beside'), new TextEncoder().encode(digests.join('\n')));
  return digests;
}

/** One document on two devices of the account, changed on both since they were the same; `folded`: the other's change is in its snapshot. */
async function changedOnBoth(folded: boolean = false): Promise<{ readonly here: Browser; readonly theirs: { readonly base: Uint8Array | null; readonly pending: Uint8Array | null } }> {
  const here: Browser = device();
  const there: Browser = device();
  await write(here, 'common ');
  for (const key of here.db.keys(ALICE)) await db(there).set(ALICE, key, ((await db(here).get(ALICE, key)) as { value: Uint8Array }).value);
  await write(here, 'AGENTSIDE');
  await write(there, 'BROWSERSIDE');
  if (folded) await fold(there);
  return { here, theirs: { base: await read(there, 'base'), pending: await read(there, 'pending') } };
}

const times = (text: string, word: string): number => text.split(word).length - 1;
async function eachOnce(doc: OpenDocument): Promise<void> {
  const model: string = await modelJson(await doc.editor().snapshot());
  expect([times(model, 'common'), times(model, 'AGENTSIDE'), times(model, 'BROWSERSIDE')]).toEqual([1, 1, 1]);
}
const besideKeys = (on: Browser): string[] => on.db.keys(ALICE).filter((k: string): boolean => k.includes('#beside-'));

describe('a version of a chat document kept beside this device\'s copy', () => {
  it.each([[false], [true]])('comes in when the document is opened, is stored with it, and is then removed, the list left to the agent (all in its snapshot: %s)', async (folded: boolean) => {
    const { here, theirs } = await changedOnBoth(folded);
    expect(theirs.pending === null).toBe(folded);
    await putBeside(here, [theirs]);
    const { doc } = await open(here);
    await vi.waitFor((): void => { expect(besideKeys(here)).toEqual([]); });
    await eachOnce(doc);
    await doc.close();
    expect(here.db.keys(ALICE)).toContain(at('beside'));
    const again: Opened = await open(here);
    await eachOnce(again.doc);
    expect(again.doc.problems).toEqual([]);
    await again.doc.close();
  });

  it('is still there where the merged document could not be stored, and comes in once at the next opening', async () => {
    const { here, theirs } = await changedOnBoth();
    await putBeside(here, [theirs]);
    here.db.failWrites = true;
    const { doc } = await open(here);
    await vi.waitFor((): void => { expect(doc.problems.map((p) => p.kind)).toContain('storeFailed'); });
    expect(besideKeys(here)).toHaveLength(2);
    here.db.failWrites = false;
    await doc.close();
    const again: Opened = await open(here);
    await vi.waitFor((): void => { expect(besideKeys(here)).toEqual([]); });
    await eachOnce(again.doc);
    await again.doc.close();
  });

  it('comes in once with two windows opening the document together', async () => {
    const { here, theirs } = await changedOnBoth();
    await putBeside(here, [theirs]);
    const [one, two]: Opened[] = await Promise.all([open(here), open(here)]);
    await vi.waitFor(async (): Promise<void> => {
      expect(besideKeys(here)).toEqual([]);
      for (const { doc } of [one, two]) await eachOnce(doc);
    });
    await one.doc.close();
    await two.doc.close();
    const again: Opened = await open(here);
    await eachOnce(again.doc);
    await again.doc.close();
  });

  it('that cannot be read stays, is said, and keeps neither the document nor another version back', async () => {
    const { here, theirs } = await changedOnBoth();
    const [bad]: string[] = await putBeside(here, [{ base: Uint8Array.of(0xff, 1), pending: null }, theirs]);
    const { doc } = await open(here);
    await vi.waitFor((): void => { expect(besideKeys(here)).toEqual([at(`beside-${bad}-base`)]); });
    await eachOnce(doc);
    expect(doc.problems.map((p) => p.kind)).toEqual(['versionBesideLeft']);
    expect(describeChatProblem({ kind: 'versionBesideLeft', cause: new Error('The disk is full.') }))
      .toBe('Some changes made to this document without the Citadel Agent could not be added: The disk is full. They are kept on this device');
    await doc.close();
  });

  it('is asked for by nothing but its list: a document with none is opened with no write of its own', async () => {
    const here: Browser = device();
    await write(here, 'alone');
    const before: number = here.db.requests.filter((r) => r.op !== 'get').length;
    const { doc } = await open(here);
    await vi.waitFor((): void => { expect(here.db.requests.some((r) => r.key === at('beside'))).toBe(true); });
    await doc.close();
    expect(here.db.requests.filter((r) => r.op !== 'get')).toHaveLength(before);
    expect(await snapshotText((await open(here)).doc.editor())).toContain('alone');
  });
});

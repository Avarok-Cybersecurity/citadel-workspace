/**
 * The everything view lists the chats the member is in, and reads each one's events through that
 * chat's own install (chat-reads.ts): bound for the read, let go after it, one chat at a time.
 * A chat whose install cannot be bound says why; without a reader it says where to see it.
 * Over the real ports, gate and core, each chat's store its own (tree-rig.ts).
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { GlueBound, GlueHandle } from '@/components/office/app-zone/app-zone-environment';
import { installOf } from '@/test/app-install-fixture';
import type { PageNode } from '@/lib/citadel-apps/runtime/nodes-port';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { CALENDAR_APP_ID } from '../app-id';
import type { CalendarEngine } from '../engine/calendar-engine';
import { accessibleSources, type CalendarSource } from '../sources/calendar-sources';
import { chatReader, ChatUnbound, type ChatReader } from '../sources/chat-reads';
import type { AppsPushes } from '@/lib/citadel-apps/runtime/storage-changed';
import { CHAT_ELSEWHERE, useEverything, type SourceLoad } from '../sources/use-everything';
import { event, realEngine } from './engine-rig';
import { memberGlue, member, TopicGroup, treeOf, type Member } from './tree-rig';

const engine: CalendarEngine = realEngine();
const tree: Record<string, PageNode> = treeOf({ [WORKSPACE_ROOT_ID]: null, n1: WORKSPACE_ROOT_ID });
const group: TopicGroup = new TopicGroup();
const design: AppInstall = installOf(CALENDAR_APP_ID, { GroupChat: { group_id: 'g-design', members: ['amy', 'bob'] } }, { id: 'design' });
const withBob: AppInstall = installOf(CALENDAR_APP_ID, { PeerChat: { members: ['amy', 'bob'] } }, { id: 'with-bob' });
const INSTALLS: AppInstall[] = [installOf(CALENDAR_APP_ID, 'Workspace', { id: 'ws' }), design, withBob];

/** Each chat's store, with one event in it. */
function chatStores(): Map<string, Map<string, Uint8Array>> {
  const stores: Map<string, Map<string, Uint8Array>> = new Map([['design', new Map()], ['with-bob', new Map()]]);
  for (const [id, title] of [['design', 'Design review'], ['with-bob', 'Lunch with Bob']] as const) {
    member('bob', stores.get(id) as Map<string, Uint8Array>, tree, group).store.put('scope', `cal/event/${id}`, engine.encodeEvent(event({ id, origin_node: WORKSPACE_ROOT_ID, author: 'bob', title })));
  }
  return stores;
}

interface Binder { readonly bind: (install: AppInstall) => GlueHandle; readonly open: () => number; readonly most: () => number; readonly closed: string[] }

function binder(stores: Map<string, Map<string, Uint8Array>>, stopped: ReadonlySet<string> = new Set()): Binder {
  let open: number = 0;
  let most: number = 0;
  const closed: string[] = [];
  const bind = (install: AppInstall): GlueHandle => {
    open += 1;
    most = Math.max(most, open);
    const ready: Promise<GlueBound> = Promise.resolve(stopped.has(install.id)
      ? { kind: 'stopped', why: 'This page is already running as many apps as it can, so Calendar was not started.' }
      : { kind: 'bound', instance: memberGlue('amy', stores.get(install.id) as Map<string, Uint8Array>, tree, group).glue });
    return { ready, close: async (): Promise<void> => { open -= 1; closed.push(install.id); } };
  };
  return { bind, open: () => open, most: () => most, closed };
}

/** The server's pushes, as a test sends them: none unless `push` is called. */
const NO_PUSHES: AppsPushes = (): (() => void) => (): void => {};
function pushesHere(): { pushes: AppsPushes; push: (answer: unknown) => void } {
  const listeners: Set<(answer: unknown) => void> = new Set();
  return { pushes: (l: (answer: unknown) => void): (() => void) => { listeners.add(l); return (): void => { listeners.delete(l); }; }, push: (answer: unknown): void => listeners.forEach((l) => l(answer)) };
}

const chatsById = (): Map<string, AppInstall> => new Map([['group:g-design', design], ['peer:bob', withBob]]);
const sources: CalendarSource[] = accessibleSources({ installs: INSTALLS, me: 'amy', pages: [{ id: 'n1', name: 'Planning', parentId: null }], chatLabel: (c) => c.kind });

function everything(readChat: ChatReader | null): { current: ReadonlyMap<string, SourceLoad> } {
  const page: Member = member('amy', new Map(), tree, group);
  return renderHook(() => useEverything(page.ports, engine, sources, 'page:n1', true, readChat)).result;
}

const titles = (load: SourceLoad | undefined): unknown => (load?.kind === 'ready' ? load.entries.map((e) => (e.source === 'inherited' ? e.source : [e.source, e.event.title])) : load);

describe("the everything view's chats", () => {
  it("reads each chat's events through its own install, one at a time, and lets each go", async () => {
    const b: Binder = binder(chatStores());
    const result: { current: ReadonlyMap<string, SourceLoad> } = everything(chatReader(chatsById(), b.bind, engine, NO_PUSHES));
    await waitFor(() => expect(b.closed).toHaveLength(2));
    await waitFor(() => expect(titles(result.current.get('peer:bob'))).toEqual([['chat', 'Lunch with Bob']]));
    expect(titles(result.current.get('group:g-design'))).toEqual([['chat', 'Design review']]);
    expect([b.most(), b.open()]).toEqual([1, 0]);
  });

  it('says why a chat could not be read, and still reads the others', async () => {
    const b: Binder = binder(chatStores(), new Set(['design']));
    const result: { current: ReadonlyMap<string, SourceLoad> } = everything(chatReader(chatsById(), b.bind, engine, NO_PUSHES));
    await waitFor(() => expect(titles(result.current.get('peer:bob'))).toEqual([['chat', 'Lunch with Bob']]));
    expect(result.current.get('group:g-design')).toEqual({ kind: 'failed', reason: 'This page is already running as many apps as it can, so Calendar was not started.' });
    expect(b.closed.sort()).toEqual(['design', 'with-bob']);
  });

  it('says where to see a chat when the page cannot read it', async () => {
    const result: { current: ReadonlyMap<string, SourceLoad> } = everything(null);
    await waitFor(() => expect(result.current.get('peer:bob')).toEqual({ kind: 'failed', reason: CHAT_ELSEWHERE }));
  });

  it("reads a chat again when the server says its store changed, and only that chat", async () => {
    const stores: Map<string, Map<string, Uint8Array>> = chatStores();
    const b: Binder = binder(stores);
    const server: { pushes: AppsPushes; push: (answer: unknown) => void } = pushesHere();
    const result: { current: ReadonlyMap<string, SourceLoad> } = everything(chatReader(chatsById(), b.bind, engine, server.pushes));
    await waitFor(() => expect(b.closed).toHaveLength(2));
    member('bob', stores.get('with-bob') as Map<string, Uint8Array>, tree, group).store.put('scope', 'cal/event/tea', engine.encodeEvent(event({ id: 'tea', origin_node: WORKSPACE_ROOT_ID, author: 'bob', title: 'Tea with Bob' })));
    // Another install's change, and a node's, are not this chat's.
    server.push({ StorageChanged: { install_id: 'design', backend: 'scope', keys: ['cal/event/x'] } });
    server.push({ StorageChanged: { install_id: 'with-bob', backend: { node: { node_id: 'n1' } }, keys: ['cal/event/x'] } });
    await new Promise((r) => setTimeout(r, 50));
    expect(b.closed.filter((id: string) => id === 'with-bob')).toHaveLength(1);
    server.push({ StorageChanged: { install_id: 'with-bob', backend: 'scope', keys: ['cal/event/tea'] } });
    await waitFor(() => expect(titles(result.current.get('peer:bob'))).toEqual(expect.arrayContaining([['chat', 'Tea with Bob']])));
  });

  it('refuses a chat the Calendar is no longer in', async () => {
    const read: ChatReader = chatReader(new Map(), binder(chatStores()).bind, engine, NO_PUSHES);
    await expect(read.read('peer:bob')).rejects.toBeInstanceOf(ChatUnbound);
  });
});

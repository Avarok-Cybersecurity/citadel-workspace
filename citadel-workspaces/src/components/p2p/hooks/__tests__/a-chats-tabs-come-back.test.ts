/**
 * A chat's document tabs, their order and the one in front come back when the chat is opened
 * again (a reload, another window, the installed app: each is a new hook over the same device
 * records). Real: useP2PTabs, the kept-tab rules, the store and its lock turns. Replaced: where
 * the record sits (a Map for IndexedDB, absent in jsdom) and the canvas opener, which records
 * what it was asked to open and opens nothing, or fails, as the test says.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor, type RenderHookResult } from '@testing-library/react';
import { useP2PTabs, type P2PTabs } from '../useP2PTabs';
import type { ChatDocumentOpener } from '@/components/p2p/chat-document/chat-document-opening';
import type { DocumentPort } from '@/lib/chat/transport/chat-transport';
import { memoryTabMemory } from '@/lib/chat/tab-memory/__tests__/doubles/memory-tab-memory';
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';

const ME: bigint = 7n;
const BOB: bigint = 9n;

interface Device { readonly records: Map<string, unknown>; readonly locks: ExclusiveLocks; readonly opened: string[] }
const device = (): Device => ({ records: new Map<string, unknown>(), locks: memoryExclusiveLocks(), opened: [] });

function portOn(d: Device, fails: ReadonlySet<string> = new Set<string>()): DocumentPort {
  return {
    sharedWith: 'Shared live with Bob',
    opening: {
      opener: async (): Promise<ChatDocumentOpener> => (request: Parameters<ChatDocumentOpener>[0]): never => {
        d.opened.push(request.docId);
        throw new Error(fails.has(request.docId) ? 'the document is not there any more' : 'no canvas in this test');
      },
    },
    invite: async (): Promise<void> => undefined,
    onActivity: (): (() => void) => (): void => undefined,
  };
}

/** One window of the chat with Bob on this device. */
function openChat(d: Device, fails?: ReadonlySet<string>): RenderHookResult<P2PTabs, unknown> {
  const memory: TabMemoryPort = memoryTabMemory(d.records, d.locks).forChat(ME, { kind: 'peer', cid: BOB });
  const port: DocumentPort = portOn(d, fails);
  return renderHook((): P2PTabs => useP2PTabs({ documents: port, currentUserCid: ME, onShown: (): void => undefined, memory }));
}

const ids = (tabs: P2PTabs): string[] => tabs.tabsWithUnread.map((t: { id: string }): string => t.id);
const openDoc = (hook: RenderHookResult<P2PTabs, unknown>, id: string): void => act((): void => hook.result.current.handleOpenDocument({ documentId: id, title: id }));
const settle = (): Promise<void> => act(async (): Promise<void> => { await new Promise((r: (v: unknown) => void) => setTimeout(r, 0)); });

describe('a chat\'s tabs on return', () => {
  it('come back in the order they were dragged to, with the same tab in front', async () => {
    const d: Device = device();
    const first: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await settle();
    for (const id of ['cdoc-a', 'cdoc-b', 'cdoc-c']) openDoc(first, id);
    act((): void => first.result.current.handleMoveTab('doc-cdoc-c', 0));
    act((): void => first.result.current.handleTabSelect('doc-cdoc-a'));
    await settle();
    first.unmount();
    d.opened.length = 0;

    const again: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await waitFor((): void => expect(ids(again.result.current)).toEqual(['messages', 'doc-cdoc-c', 'doc-cdoc-a', 'doc-cdoc-b']));
    expect(again.result.current.activeTabId).toBe('doc-cdoc-a');
    // Only the tab in front is opened on return; the others open when chosen.
    await waitFor((): void => expect(d.opened).toEqual(['cdoc-a']));
    act((): void => again.result.current.handleTabSelect('doc-cdoc-b'));
    await waitFor((): void => expect(d.opened).toEqual(['cdoc-a', 'cdoc-b']));
  });

  it('come back on Messages after the tab in front was closed', async () => {
    const d: Device = device();
    const first: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await settle();
    openDoc(first, 'cdoc-a');
    openDoc(first, 'cdoc-b');
    act((): void => first.result.current.handleCloseTab('doc-cdoc-b'));
    await settle();
    first.unmount();
    const again: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await waitFor((): void => expect(ids(again.result.current)).toEqual(['messages', 'doc-cdoc-a']));
    expect(again.result.current.activeTabId).toBe('messages');
  });

  it('keep what two windows of the same chat opened, neither duplicated nor lost', async () => {
    const d: Device = device();
    const one: RenderHookResult<P2PTabs, unknown> = openChat(d);
    const two: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await settle();
    openDoc(one, 'cdoc-a');
    openDoc(two, 'cdoc-b');
    openDoc(two, 'cdoc-a');
    await settle();
    const third: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await waitFor((): void => expect(ids(third.result.current)).toEqual(['messages', 'doc-cdoc-a', 'doc-cdoc-b']));
  });

  it('keep a tab opened before the kept ones were read', async () => {
    const d: Device = device();
    const first: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await settle();
    openDoc(first, 'cdoc-a');
    await settle();
    first.unmount();
    const again: RenderHookResult<P2PTabs, unknown> = openChat(d);
    openDoc(again, 'cdoc-new');
    await waitFor((): void => expect(ids(again.result.current)).toEqual(['messages', 'doc-cdoc-a', 'doc-cdoc-new']));
    expect(again.result.current.activeTabId).toBe('doc-cdoc-new');
  });

  it('drop quietly a tab this version cannot open, and say why for one that no longer opens', async () => {
    const d: Device = device();
    const first: RenderHookResult<P2PTabs, unknown> = openChat(d);
    await settle();
    openDoc(first, '1b4e28ba-2fa1-11d2-883f-0016d3cca427');
    openDoc(first, 'cdoc-gone');
    await settle();
    first.unmount();
    const again: RenderHookResult<P2PTabs, unknown> = openChat(d, new Set<string>(['cdoc-gone']));
    await waitFor((): void => expect(ids(again.result.current)).toEqual(['messages', 'doc-cdoc-gone']));
    await waitFor((): void => expect(again.result.current.documents.get('cdoc-gone')?.kind).toBe('unopened'));
    act((): void => again.result.current.handleCloseTab('doc-cdoc-gone'));
    expect(ids(again.result.current)).toEqual(['messages']);
  });
});

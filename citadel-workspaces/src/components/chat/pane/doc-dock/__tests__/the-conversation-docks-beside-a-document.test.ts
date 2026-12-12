/**
 * The dock over the chat's real tabs (useP2PTabs): where the conversation is as documents open and
 * close, what the tabs mean beside a docked conversation, and what counts as "in front" for the
 * read gates. The documents port opens nothing (its opener never settles): what is tested is the
 * tabs and the dock, not the canvas.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { useP2PTabs, type P2PTabs } from '@/components/p2p/hooks/useP2PTabs';
import type { ChatDocumentOpener } from '@/components/p2p/chat-document/chat-document-opening';
import type { DocumentPort } from '@/lib/chat/transport/chat-transport';
import { useDocDock, type DocDock } from '../use-doc-dock';
import { createDockWidthPreference, type DockWidthPreference } from '@/lib/chat/doc-dock/dock-width-preference';

const WIDE: number = 1200;
const NARROW: number = 600;

const PORT: DocumentPort = {
  sharedWith: 'Shared live with Bob',
  opening: { opener: (): Promise<ChatDocumentOpener> => new Promise<ChatDocumentOpener>((): void => undefined) },
  invite: async (): Promise<void> => undefined,
  onActivity: (): (() => void) => (): void => undefined,
};

const NOT_RECORDED = (): void => undefined;
/** A device that has never kept a width: the dock takes its share (the width rules are dock-geometry's tests). */
const NONE_KEPT: DockWidthPreference = createDockWidthPreference({ read: async (): Promise<unknown> => undefined, write: async (): Promise<void> => undefined });

interface Both { tabs: P2PTabs; dock: DocDock }

function useBoth(): Both {
  // The dock is about where the conversation goes; what Recent records is tested beside the menu.
  const tabs: P2PTabs = useP2PTabs({ documents: PORT, currentUserCid: 1n, onShown: NOT_RECORDED, memory: null });
  return { tabs, dock: useDocDock(tabs, NONE_KEPT) };
}

function chat(width: number): RenderHookResult<Both, unknown> {
  const hook: RenderHookResult<Both, unknown> = renderHook(useBoth);
  act((): void => hook.result.current.dock.measure(width));
  return hook;
}

const open = (hook: RenderHookResult<Both, unknown>, documentId: string): void =>
  act((): void => hook.result.current.tabs.handleOpenDocument({ documentId, title: documentId }));

describe('the conversation beside a document', () => {
  it('is the whole chat until a document opens, then docks beside it', () => {
    const hook: RenderHookResult<Both, unknown> = chat(WIDE);
    expect(hook.result.current.dock.view).toBe('conversation');
    open(hook, 'cdoc-a');
    expect(hook.result.current.dock.view).toBe('docked');
    expect(hook.result.current.dock.shownTab?.documentId).toBe('cdoc-a');
    expect(hook.result.current.dock.inFront).toBe(true);
    expect(hook.result.current.dock.readingTabRef.current).toBe('messages');
  });

  it('takes turns with the document in tabs where the chat is too narrow', () => {
    const hook: RenderHookResult<Both, unknown> = chat(NARROW);
    open(hook, 'cdoc-a');
    expect(hook.result.current.dock.view).toBe('document');
    expect(hook.result.current.dock.inFront).toBe(false);
    expect(hook.result.current.dock.readingTabRef.current).toBe('doc-cdoc-a');
    act((): void => hook.result.current.dock.select('messages'));
    expect(hook.result.current.dock.view).toBe('conversation');
    expect(hook.result.current.dock.revealed).toBe(1);
  });

  it('shows the conversation alone when Messages is chosen: the document closed, nothing docked, the keyboard in the conversation', () => {
    const hook: RenderHookResult<Both, unknown> = chat(WIDE);
    open(hook, 'cdoc-a');
    expect(hook.result.current.dock.view).toBe('docked');
    act((): void => hook.result.current.dock.select('messages'));
    expect(hook.result.current.tabs.activeTabId).toBe('messages');
    expect(hook.result.current.dock.view).toBe('conversation');
    expect(hook.result.current.dock.shownTab).toBeNull();
    expect(hook.result.current.dock.inFront).toBe(true);
    expect(hook.result.current.dock.revealed).toBe(1);
    // The document's tab stays, and choosing it docks the conversation beside it again.
    act((): void => hook.result.current.dock.select('doc-cdoc-a'));
    expect(hook.result.current.dock.view).toBe('docked');
    expect(hook.result.current.dock.shownTab?.documentId).toBe('cdoc-a');
  });

  it('folds out of the way and is not in front while folded; Messages then shows it alone, and the document docks it unfolded', () => {
    const hook: RenderHookResult<Both, unknown> = chat(WIDE);
    open(hook, 'cdoc-a');
    act((): void => hook.result.current.dock.fold());
    expect(hook.result.current.dock.view).toBe('folded');
    expect(hook.result.current.tabs.activeTabId).toBe('doc-cdoc-a');
    expect(hook.result.current.dock.inFront).toBe(false);
    act((): void => hook.result.current.dock.select('messages'));
    expect(hook.result.current.dock.view).toBe('conversation');
    expect(hook.result.current.dock.inFront).toBe(true);
    act((): void => hook.result.current.dock.select('doc-cdoc-a'));
    expect(hook.result.current.dock.view).toBe('docked');
  });

  it('goes back to the whole chat when the shown document closes', () => {
    const hook: RenderHookResult<Both, unknown> = chat(WIDE);
    open(hook, 'cdoc-a');
    act((): void => hook.result.current.tabs.handleCloseTab('doc-cdoc-a'));
    expect(hook.result.current.dock.view).toBe('conversation');
  });

  it('shows the document chosen last, and stays docked beside another when one of two closes', () => {
    const hook: RenderHookResult<Both, unknown> = chat(WIDE);
    open(hook, 'cdoc-a');
    open(hook, 'cdoc-b');
    expect(hook.result.current.dock.shownTab?.documentId).toBe('cdoc-b');
    act((): void => hook.result.current.dock.select('doc-cdoc-a'));
    expect(hook.result.current.dock.shownTab?.documentId).toBe('cdoc-a');
    act((): void => hook.result.current.tabs.handleCloseTab('doc-cdoc-b'));
    expect(hook.result.current.dock.view).toBe('docked');
  });

  it('clears the Messages mark once the conversation is on screen beside the document', () => {
    const hook: RenderHookResult<Both, unknown> = chat(NARROW);
    open(hook, 'cdoc-a');
    // Behind its tab, a message that arrives marks Messages (the read gates see the document's tab).
    act((): void => hook.result.current.tabs.setMessagesHasUnread(true));
    expect(hook.result.current.tabs.tabsWithUnread[0].hasUnread).toBe(true);
    act((): void => hook.result.current.dock.measure(WIDE));
    expect(hook.result.current.tabs.tabsWithUnread[0].hasUnread).toBe(false);
  });

  it('moves from the dock to tabs, and back, as the chat narrows and widens', () => {
    const hook: RenderHookResult<Both, unknown> = chat(WIDE);
    open(hook, 'cdoc-a');
    act((): void => hook.result.current.dock.measure(NARROW));
    expect(hook.result.current.dock.view).toBe('document');
    act((): void => hook.result.current.dock.measure(WIDE));
    expect(hook.result.current.dock.view).toBe('docked');
  });
});

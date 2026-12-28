/**
 * A change to a sent message, typed and not saved: it holds the page's own reload, comes through one that
 * has to happen, and is the same edit afterwards, for the account that made it. Real composer, stores and
 * handoff, jsdom's sessionStorage; the transport is the suite's double. A chosen file is told of here too.
 */
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { peerTransportFor } from '@/components/p2p/__tests__/doubles/peer-transport';
import { EDIT_HANDOFF_KEY } from '@/lib/chat/chat-carry';
import { reloadKeepsText, restoreHandedOffDrafts, stashForReload } from '@/lib/chat/draft-handoff';
import { clearAllDraftsForTests, loadDraft, scopedDraftKey } from '@/lib/chat/draft-store';
import { editIn, keepEdit } from '@/lib/chat/unfinished-edits';
import type { ChatMessage, ChatTransport } from '@/lib/chat/transport/chat-transport';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { reloadHolds } from '@/lib/pwa/reload-safety';
import { useP2PCompose } from '../useP2PCompose';
import { useStagedFiles, type StagedFilesView } from '../use-staged-files';

type Composer = ReturnType<typeof useP2PCompose>;
const transport: ChatTransport = peerTransportFor({ cid: 42n, name: 'Bob' }, null);
const KEY: string = transport.conversationKey;
const sent: ChatMessage = { id: 'm1', content: 'see you at 5', timestamp: 1, index: 1, status: 'sent', message_type: 'text', author: { own: true, name: 'Me', username: null }, share: null };
const editMessage: Mock<(id: string, text: string) => Promise<void>> = vi.fn(async (): Promise<void> => undefined);
const composer = (messages: ChatMessage[]): RenderHookResult<Composer, unknown> =>
  renderHook((): Composer => useP2PCompose({ transport, messages, editMessage, createDocument: vi.fn() }));

beforeEach((): void => { instanceManager.setCid(7n); clearAllDraftsForTests(); window.sessionStorage.clear(); editMessage.mockClear(); });
afterEach((): void => { for (const cid of [7n, 8n]) { instanceManager.setCid(cid); keepEdit(scopedDraftKey(KEY), null); } });

/** Types an edit, then reloads the page: its memory goes. */
function editThenReload(): void {
  const before: RenderHookResult<Composer, unknown> = composer([sent]);
  act((): void => before.result.current.handleStartEdit('m1', sent.content));
  act((): void => before.result.current.setInputMessage('see you at 6'));
  before.unmount();
  expect(reloadHolds()).toEqual(['message edit']);
  expect(stashForReload(window.sessionStorage)).toBe(true);
  keepEdit(scopedDraftKey(KEY), null);
  clearAllDraftsForTests();
  restoreHandedOffDrafts(window.sessionStorage);
}

describe('a half-made edit', () => {
  it('is the same edit after a reload, before its message is even loaded, and saves as one', async () => {
    editThenReload();
    expect(window.sessionStorage.getItem(EDIT_HANDOFF_KEY)).toBeNull();
    expect(loadDraft(KEY)).toBe('');
    const after: RenderHookResult<Composer, unknown> = composer([]);
    expect([after.result.current.inputMessage, after.result.current.editingMessage?.content]).toEqual(['see you at 6', 'see you at 5']);
    await act((): Promise<void> => after.result.current.handleSendMessage());
    expect(editMessage).toHaveBeenCalledWith('m1', 'see you at 6');
    expect(reloadHolds()).toEqual([]);
  });

  it('is not shown to the other account of this tab', () => {
    editThenReload();
    instanceManager.setCid(8n);
    const other: RenderHookResult<Composer, unknown> = composer([]);
    expect([other.result.current.inputMessage, other.result.current.editingMessage]).toEqual(['', null]);
    other.unmount();
    instanceManager.setCid(7n);
    expect(editIn(scopedDraftKey(KEY))?.text).toBe('see you at 6');
  });

  it('keeps the page where storage refuses it, and is over once cancelled', () => {
    const { result }: RenderHookResult<Composer, unknown> = composer([sent]);
    act((): void => result.current.handleStartEdit('m1', sent.content));
    expect(reloadKeepsText(null)).toBe(false);
    act((): void => result.current.cancelComposeContext());
    expect(reloadHolds()).toEqual([]);
    expect(reloadKeepsText(null)).toBe(true);
  });
});

describe('a file chosen and not sent', () => {
  const files = (key: string): RenderHookResult<StagedFilesView, unknown> => renderHook((): StagedFilesView => useStagedFiles(key, async (): Promise<void> => undefined));

  it('is asked for again after a reload, in its own chat and account, until one is chosen', () => {
    const before: RenderHookResult<StagedFilesView, unknown> = files(KEY);
    act((): void => before.result.current.add([new File(['x'], 'plan.pdf')]));
    expect(reloadHolds()).toEqual(['chosen file']);
    expect(stashForReload(window.sessionStorage)).toBe(true);
    before.unmount();
    restoreHandedOffDrafts(window.sessionStorage);

    expect(files('43').result.current.chooseAgain).toBe(false);
    instanceManager.setCid(8n);
    expect(files(KEY).result.current.chooseAgain).toBe(false);
    instanceManager.setCid(7n);
    const after: RenderHookResult<StagedFilesView, unknown> = files(KEY);
    expect(after.result.current.chooseAgain).toBe(true);
    act((): void => after.result.current.add([new File(['x'], 'plan.pdf')]));
    expect(after.result.current.chooseAgain).toBe(false);
  });
});

/** Kept text is read after the chat may be open: it appears in the box, unless something was typed there since. */
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { peerTransportFor } from '@/components/p2p/__tests__/doubles/peer-transport';
import { clearAllDraftsForTests, importDrafts, loadDraft, onDraftsChanged, scopedDraftKey, textReturned } from '@/lib/chat/draft-store';
import type { ChatTransport } from '@/lib/chat/transport/chat-transport';
import { editsFromText, keepEdit } from '@/lib/chat/unfinished-edits';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { useP2PCompose } from '../useP2PCompose';

type Composer = ReturnType<typeof useP2PCompose>;
const transport: ChatTransport = peerTransportFor({ cid: 42n, name: 'Bob' }, null);
const open = (): RenderHookResult<Composer, unknown> => renderHook((): Composer => useP2PCompose({ transport, messages: [], editMessage: vi.fn(), createDocument: vi.fn() }));
const KEY = (): string => scopedDraftKey(transport.conversationKey);
const returned = (): void => act((): void => textReturned.set(textReturned.get() + 1));

describe('a chat that was open before its kept text was read', () => {
  beforeEach((): void => { instanceManager.setCid(7n); clearAllDraftsForTests(); keepEdit(KEY(), null); });

  it('shows the draft, and opening it told nobody that a draft was removed', () => {
    const removed: ReturnType<typeof vi.fn<() => void>> = vi.fn<() => void>();
    const stop: () => void = onDraftsChanged(removed);
    const chat: RenderHookResult<Composer, unknown> = open();
    expect(removed).not.toHaveBeenCalled();
    stop();
    importDrafts([[KEY(), 'half a thou']]);
    returned();
    expect(chat.result.current.inputMessage).toBe('half a thou');
    expect(loadDraft(transport.conversationKey)).toBe('half a thou');
  });

  it('goes on as an edit where it was one', () => {
    const chat: RenderHookResult<Composer, unknown> = open();
    editsFromText(JSON.stringify([[KEY(), { message: { id: 'm1', content: 'at 5', message_type: 'text' }, text: 'at 6' }]]));
    returned();
    expect([chat.result.current.inputMessage, chat.result.current.editingMessage?.id]).toEqual(['at 6', 'm1']);
  });

  it('keeps what was typed since', () => {
    const chat: RenderHookResult<Composer, unknown> = open();
    act((): void => chat.result.current.setInputMessage('new'));
    returned();
    expect(chat.result.current.inputMessage).toBe('new');
  });
});

/**
 * The composer's link card, over the real composer hook and the transport double: asked for once
 * the address stands, sent when it is on screen, never waited for, and gone for good with its x.
 */
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllDraftsForTests, scopedDraftKey } from '@/lib/chat/draft-store';
import { keepEdit } from '@/lib/chat/unfinished-edits';
import type { ChatMessage, ChatTransport, TextSend } from '@/lib/chat/transport/chat-transport';
import type { LinkCard } from '@/lib/chat/link-card/link-card';
import { useP2PCompose } from '../useP2PCompose';
import { SETTLE_MS } from '../use-link-card';

vi.mock('@/hooks/use-toast', () => ({ useToast: (): { toast: () => void } => ({ toast: (): void => undefined }) }));

type Hook = RenderHookResult<ReturnType<typeof useP2PCompose>, unknown>;
const A: string = 'https://example.com/a';
const B: string = 'https://example.com/b';
const cardOf = (url: string): LinkCard => ({ url, title: `Page ${url}`, siteName: null, picture: null });

let sent: TextSend[];
let asked: string[];
let answers: Map<string, (card: LinkCard | null) => void>;

/** Only what the composer reads of a transport. */
function transport(previews: boolean): ChatTransport {
  return {
    conversationKey: 'peer:1', status: null,
    send: { text: async (message: TextSend): Promise<void> => { sent.push(message); message.onRecorded(); } },
    previews: previews ? { preview: (address: string): Promise<LinkCard | null> => { asked.push(address); return new Promise((resolve) => { answers.set(address, resolve); }); } } : null,
  } as unknown as ChatTransport;
}
const OWN: ChatMessage = { id: 'm', content: A, message_type: 'text' } as unknown as ChatMessage;
function compose(previews: boolean = true): Hook {
  const over: ChatTransport = transport(previews);
  const messages: ChatMessage[] = [OWN];
  return renderHook(() => useP2PCompose({ transport: over, messages, editMessage: vi.fn(async () => undefined), createDocument: vi.fn() }));
}
const type = (hook: Hook, text: string): void => { act(() => hook.result.current.setInputMessage(text)); };
const settle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(SETTLE_MS); });
const answer = (address: string, card: LinkCard | null): Promise<void> => act(async () => { answers.get(address)?.(card); });
const send = (hook: Hook): Promise<void> => act(async () => { await hook.result.current.handleSendMessage(); });

beforeEach(() => { vi.useFakeTimers(); clearAllDraftsForTests(); keepEdit(scopedDraftKey('peer:1'), null); sent = []; asked = []; answers = new Map(); });
afterEach(() => { vi.useRealTimers(); });

describe('the card of a link being written', () => {
  it('is asked for once the address stands, and goes with the message', async () => {
    const hook: Hook = compose();
    type(hook, 'https://example.co');
    type(hook, `see ${A}`);
    expect(asked).toEqual([]);
    await settle();
    expect(asked).toEqual([A]);
    await answer(A, cardOf(A));
    type(hook, `see ${A} today`);
    await settle();
    expect(asked).toEqual([A]);
    expect(hook.result.current.linkCard.card).toEqual(cardOf(A));
    await send(hook);
    expect(sent.map((s: TextSend) => [s.content, s.card])).toEqual([[`see ${A} today`, cardOf(A)]]);
    expect(hook.result.current.linkCard.card).toBeNull();
  });

  it('is not waited for: a message sent before it has none, and it does not turn up in the next', async () => {
    const hook: Hook = compose();
    type(hook, A);
    await settle();
    await send(hook);
    expect(sent.map((s: TextSend) => s.card)).toEqual([null]);
    await answer(A, cardOf(A));
    expect(hook.result.current.linkCard.card).toBeNull();
  });

  it('stays off once removed, while that link is there', async () => {
    const hook: Hook = compose();
    type(hook, A);
    await settle();
    await answer(A, cardOf(A));
    act(() => hook.result.current.linkCard.dismiss());
    type(hook, `${A} and more`);
    await settle();
    expect(hook.result.current.linkCard.card).toBeNull();
    await send(hook);
    expect(sent.map((s: TextSend) => s.card)).toEqual([null]);
  });

  it('is never another link\'s, when that answer comes late', async () => {
    const hook: Hook = compose();
    type(hook, A);
    await settle();
    type(hook, B);
    await settle();
    await answer(B, cardOf(B));
    await answer(A, cardOf(A));
    expect(hook.result.current.linkCard.card).toEqual(cardOf(B));
  });

  it('goes at once when its link is replaced, before the next is asked for', async () => {
    const hook: Hook = compose();
    type(hook, A);
    await settle();
    await answer(A, cardOf(A));
    type(hook, B);
    expect(hook.result.current.linkCard.card).toBeNull();
    await send(hook);
    expect(sent.map((s: TextSend) => s.card)).toEqual([null]);
  });

  it('is not asked for while a message is being edited', async () => {
    const hook: Hook = compose();
    act(() => hook.result.current.handleStartEdit('m', A));
    await settle();
    expect(asked).toEqual([]);
  });

  it('is not asked for where the conversation cannot carry one', async () => {
    const hook: Hook = compose(false);
    type(hook, A);
    await settle();
    await send(hook);
    expect(sent.map((s: TextSend) => s.card)).toEqual([null]);
  });
});

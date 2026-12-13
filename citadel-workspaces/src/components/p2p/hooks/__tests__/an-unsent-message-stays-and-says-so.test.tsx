/**
 * A message sent as the agent died had no bubble, a toast that read "Session unavailable to this
 * connection", and then nothing: only the text still in the box said it had not gone.
 *
 * Now the bubble exists from Send (optimistic-send), so a refusal is said on the bubble, with Retry,
 * and the text is never pushed back into the box. The box's own notice is left for a send that
 * could not even be drawn (a channel in a tab still signing in).
 *
 * Mocked: the messenger, whose send needs a live agent (as in composer-cannot-send-twice), and the
 * toast, to see what is said where. The composer hook, the transport and the notice are the real
 * ones; `undrawable` replaces only a transport's first `text` with a refusal made before any bubble.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { useP2PCompose } from '../useP2PCompose';
import { NotSentNotice } from '@/components/chat/pane/NotSentNotice';
import { peerTransportFor } from '@/components/p2p/__tests__/doubles/peer-transport';
import { OWNERSHIP_REFUSAL } from '@/lib/sessions/ownership-refusal';
import { CONNECTION_DROPPED, notSentReason } from '@/lib/chat/not-sent';
import type { ChatMessage, ChatTransport, HistoryEvent, TextSend } from '@/lib/chat/transport/chat-transport';

const sendMessage: Mock = vi.fn();
const toast: Mock = vi.fn();
vi.mock('@/lib/p2p/p2p-messenger-manager', () => ({
  P2PMessengerManager: { getInstance: (): unknown => ({
    sendMessage, stopTypingPolling: vi.fn(), startTypingPolling: vi.fn(),
    // The history port's subscriptions, which this file only listens through: nothing arrives on them.
    onMessage: (): (() => void) => (): void => undefined, onMessageStatusChange: (): (() => void) => (): void => undefined,
  }) },
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: (): { toast: Mock } => ({ toast }) }));

const direct: ChatTransport = peerTransportFor({ cid: 42n, name: 'Bob' }, null);
let transport: ChatTransport = direct;

/** `direct`, whose first send is refused before a bubble could be drawn, as a channel's is with no signed-in self. */
function undrawable(error: Error): ChatTransport {
  let refused: boolean = false;
  return { ...direct, send: { ...direct.send, text: async (message: TextSend): Promise<void> => {
    if (!refused) { refused = true; throw error; }
    await direct.send.text(message);
  } } };
}

function Composer(): JSX.Element {
  const compose: ReturnType<typeof useP2PCompose> = useP2PCompose({ transport, messages: [], editMessage: vi.fn(), createDocument: vi.fn() });
  return (
    <>
      <NotSentNotice reason={compose.inputMessage.trim() === '' ? null : compose.notSent} onRetry={(): void => { void compose.handleSendMessage(); }} />
      <textarea ref={compose.inputRef} value={compose.inputMessage} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>): void => compose.setInputMessage(e.target.value)} />
      <button onClick={(): void => { void compose.handleSendMessage(); }}>Send</button>
    </>
  );
}

const box = (): HTMLTextAreaElement => screen.getByRole('textbox');

async function typeAndSend(text: string): Promise<void> {
  render(<Composer />);
  await userEvent.type(box(), text);
  await userEvent.click(screen.getByText('Send'));
}

describe('a message that did not go', () => {
  beforeEach(() => { clearAllDraftsForTests(); sendMessage.mockReset(); toast.mockReset(); transport = direct; });

  it('stays on screen as a failed bubble, never back in the box, and goes again with Retry', async () => {
    const seen: HistoryEvent[] = [];
    const stop: () => void = direct.history.subscribe((event: HistoryEvent): void => { seen.push(event); });
    sendMessage.mockRejectedValueOnce(new Error(OWNERSHIP_REFUSAL));
    await typeAndSend('see you at five');
    await vi.waitFor(() => expect(seen.some((e: HistoryEvent): boolean => e.kind === 'updated' && e.message.status === 'failed')).toBe(true));
    const shown: ChatMessage = (seen[0] as Extract<HistoryEvent, { kind: 'arrived' }>).message;
    expect(shown).toMatchObject({ content: 'see you at five', status: 'pending' });
    expect(box().value).toBe('');
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    expect(toast).not.toHaveBeenCalled();

    sendMessage.mockResolvedValueOnce({ ...shown, id: 'stored-1', status: 'sent' });
    await act(async () => { await direct.send.retry(shown.id); });
    expect(sendMessage).toHaveBeenLastCalledWith(42n, 'see you at five', expect.anything());
    await vi.waitFor(() => expect(seen.at(-1)).toMatchObject({ kind: 'replaced', localId: shown.id, message: { id: 'stored-1' } }));
    stop();
  });

  it('when no bubble could be drawn, stays in the box, says so in plain words, and goes with Try again', async () => {
    transport = undrawable(new Error(OWNERSHIP_REFUSAL));
    await typeAndSend('see you at five');
    expect(await screen.findByRole('alert')).toHaveTextContent(`Not sent. ${CONNECTION_DROPPED}`);
    expect(box().value).toBe('see you at five');
    expect(toast).not.toHaveBeenCalled();

    sendMessage.mockResolvedValueOnce(undefined);
    await userEvent.click(screen.getByTestId('message-not-sent-retry'));
    expect(sendMessage).toHaveBeenLastCalledWith(42n, 'see you at five', expect.anything());
    expect(box().value).toBe('');
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('is not sent again unless the person asks', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sendMessage.mockRejectedValue(new Error('the connection to the Citadel agent was lost'));
    await typeAndSend('once');
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('stops saying so once the text is removed', async () => {
    transport = undrawable(new Error('the connection to the Citadel agent was lost'));
    await typeAndSend('never mind');
    expect(screen.getByRole('alert')).not.toBeEmptyDOMElement();
    await userEvent.clear(box());
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('keeps a reason the person can act on', () => {
    expect(notSentReason(new Error('Permission denied: SendMessages required'))).toBe('Permission denied: SendMessages required');
    expect(notSentReason(new Error('ConversationSend request timed out'))).toBe(CONNECTION_DROPPED);
    expect(notSentReason({})).toBe(CONNECTION_DROPPED);
  });
});

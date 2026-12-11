/**
 * A message sent as the agent died had no bubble, a toast that read "Session unavailable to this
 * connection", and then nothing: only the text still in the box said it had not gone.
 *
 * Mocked: the messenger, whose send needs a live agent (as in composer-cannot-send-twice), and the
 * toast, to see what is said where. The composer hook, the transport and the notice are the real ones.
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
import type { ChatTransport } from '@/lib/chat/transport/chat-transport';

const sendMessage: Mock = vi.fn();
const toast: Mock = vi.fn();
vi.mock('@/lib/p2p/p2p-messenger-manager', () => ({
  P2PMessengerManager: { getInstance: (): unknown => ({ sendMessage, stopTypingPolling: vi.fn(), startTypingPolling: vi.fn() }) },
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: (): { toast: Mock } => ({ toast }) }));

const transport: ChatTransport = peerTransportFor({ cid: 42n, name: 'Bob' }, null);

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
  beforeEach(() => { clearAllDraftsForTests(); sendMessage.mockReset(); toast.mockReset(); });

  it('stays in the box, says so in plain words, and goes with Try again', async () => {
    sendMessage.mockRejectedValueOnce(new Error(OWNERSHIP_REFUSAL));
    await typeAndSend('see you at five');
    expect(await screen.findByRole('alert')).toHaveTextContent(`Not sent. ${CONNECTION_DROPPED}`);
    expect(box().value).toBe('see you at five');
    expect(toast).not.toHaveBeenCalled();

    sendMessage.mockImplementationOnce(async (_cid: bigint, _text: string, options: { onOptimisticAppend: () => void }): Promise<void> => options.onOptimisticAppend());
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
    sendMessage.mockRejectedValue(new Error('the connection to the Citadel agent was lost'));
    await typeAndSend('never mind');
    await userEvent.clear(box());
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('is left to its bubble once it has one', async () => {
    sendMessage.mockImplementation(async (_cid: bigint, _text: string, options: { onOptimisticAppend: () => void }): Promise<void> => {
      options.onOptimisticAppend();
      throw new Error('no route to peer');
    });
    await typeAndSend('has a bubble');
    expect(toast).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });

  it('keeps a reason the person can act on', () => {
    expect(notSentReason(new Error('Permission denied: SendMessages required'))).toBe('Permission denied: SendMessages required');
    expect(notSentReason(new Error('ConversationSend request timed out'))).toBe(CONNECTION_DROPPED);
    expect(notSentReason({})).toBe(CONNECTION_DROPPED);
  });
});

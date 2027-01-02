/**
 * A direct chat while the link to the contact is down, as during a call behind a VPN: a message
 * the person sent a minute ago waits, and the frames nobody wrote are refused by the agent. The
 * real pane, the real toast subscriber (hooks/use-send-failure-toasts) and the real failure
 * reader; the agent's answers are the ones it gives (requests/message.rs, requests/send_reliable.rs).
 * `send-dm-link-down-lost` adds the agent's own word that a queued message was lost.
 */
import { useEffect, useMemo } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { useSendFailureToasts } from '@/hooks/use-send-failure-toasts';
import { consumeSendFailure } from '@/lib/p2p/send-failure';
import { sendP2PMessageBytes } from '@/lib/websocket/p2p-message-dispatch';
import { directTransport } from './scenarios-optimistic-send.jsx';

const SELF = 1n;
const ADA = 2n;
export const WAITING_TEXT = 'Are you still there? The picture froze.';
export const LOST_TEXT = 'A message to ada could not be delivered. Check your recent messages to them and send again if needed.';
const NO_LINK = `Peer connection for ${ADA} not found`;
const refusal = (message, request_id) => ({ MessageSendFailure: { cid: SELF, message, request_id } });

/** The answers of a link that is down: to this window's own heartbeat, to another window's, and to a call signal. */
async function refuseWhatNobodyWrote() {
  const handed = /** @type {Array<{ Message: { request_id: string } }>} */ ([]);
  const socket = /** @type {import('@/lib/websocket/p2p-operations').P2PConfig} */ (/** @type {unknown} */ ({
    sendMessage: async (request) => { handed.push(request); }, isLeader: () => true, turnFor: () => null, securityFor: async () => 'Standard',
  }));
  await sendP2PMessageBytes(socket, SELF, ADA, new Uint8Array([1]), 'CallHeartbeat');
  const answers = [
    refusal(NO_LINK, handed[0].Message.request_id),
    refusal(NO_LINK, crypto.randomUUID()),
    refusal(NO_LINK, handed[0].Message.request_id),
    refusal('ILM refused the message: too many undelivered messages waiting', crypto.randomUUID()),
  ];
  return answers.filter((answer) => consumeSendFailure(answer)).length;
}

function LinkDown({ lost }) {
  useSendFailureToasts();
  const transport = useMemo(() => directTransport(false, [{
    id: 'waiting-1', content: WAITING_TEXT, sender_cid: SELF, recipient_cid: ADA, timestamp: Date.now() - 60_000, index: 1, status: 'sent', message_type: 'text',
  }]), []);
  useEffect(() => {
    void refuseWhatNobodyWrote().then((consumed) => {
      if (lost) consumeSendFailure(refusal(LOST_TEXT, null));
      window.__refusalsConsumed = consumed;
    });
  }, [lost]);
  return (
    <div style={{ height: '100vh' }} className="bg-background">
      <ConfirmDialogProvider><TooltipProvider>
        <ChatPane apps={null} transport={transport} pause={null} header={() => null} titleBarNote={null} />
      </TooltipProvider></ConfirmDialogProvider>
      <Toaster />
    </div>
  );
}

export const LINK_DOWN_SCENARIOS = {
  'send-dm-link-down': () => <LinkDown lost={false} />,
  'send-dm-link-down-lost': () => <LinkDown lost />,
};

/**
 * Link cards, made by the sender's own agent (`FetchLinkPreview`; agent kernel/link_preview).
 *
 * A page cannot read another site (CORS), and asking our servers to would tell them which links
 * end-to-end encrypted chats hold. So a window whose agent does not make cards -- an older agent,
 * a phone, a browser with nothing installed -- gets none, and sends its message without one.
 */
import { getPrivacySettings } from '@/lib/privacy-settings';
import { debugLog } from '@/lib/debug-config';
import { readLinkCard, type LinkCard } from '@/lib/chat/link-card/link-card';
import type { LinkPreviewPort } from '@/lib/chat/link-card/link-preview-port';
import { requestResponse } from '../websocket/request-response';
import { agentPreviewsLinks } from './capabilities';
import { answerTo, conversationSender, type RequestSender } from './sender';

/** The agent gives a page eight seconds; this is the wait for its answer. */
const ANSWER_MS: number = 10_000;

async function ask(send: RequestSender, cid: bigint, url: string): Promise<LinkCard | null> {
  const requestId: string = crypto.randomUUID();
  const answer: { readonly preview: unknown } = await requestResponse<{ readonly preview: unknown }>({
    request: { FetchLinkPreview: { request_id: requestId, cid, url } },
    requestId,
    sendRequest: (request: unknown, id?: string): Promise<void> => send(request as Record<string, unknown>, id),
    timeoutMs: ANSWER_MS,
    operationName: 'FetchLinkPreview',
    matcher: {
      matchSuccess: (message: Record<string, unknown>): { readonly preview: unknown } | undefined => {
        const found: Record<string, unknown> | undefined = answerTo(message, 'LinkPreviewResponse', requestId);
        return found === undefined ? undefined : { preview: found.preview };
      },
      matchFailure: (message: Record<string, unknown>): string | undefined => {
        const failed: Record<string, unknown> | undefined = answerTo(message, 'LinkPreviewFailure', requestId);
        return failed === undefined ? undefined : `refused: ${String(failed.refusal)}`;
      },
    },
  });
  const card: LinkCard | null = readLinkCard(answer.preview);
  return card?.url === url ? card : null;
}

export function agentLinkPreviews(cid: bigint): LinkPreviewPort {
  return {
    preview: async (address: string): Promise<LinkCard | null> => {
      try {
        // The choice first: with cards off, nothing is asked of anyone.
        if (!getPrivacySettings().previewLinks || !(await agentPreviewsLinks())) return null;
        const send: RequestSender | null = conversationSender();
        return send === null ? null : await ask(send, cid, address);
      } catch (error) {
        // The address stays out of the log: it is part of a private message.
        debugLog('LinkPreviews', 'No card for this link:', error);
        return null;
      }
    },
  };
}

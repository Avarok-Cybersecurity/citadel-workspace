/** One VPN question to the agent, answered with a view or a refusal; a timeout or a lost socket rejects. */
import { requestResponse } from '../websocket/request-response';
import { conversationSender, type RequestSender } from '../agent-conversations/sender';

type Message = Record<string, unknown>;

export function askAgent<Answer>(variant: string, body: Message, timeoutMs: number, answerTo: (message: Message, requestId: string) => Answer | undefined): Promise<Answer> {
  const send: RequestSender | null = conversationSender();
  if (!send) return Promise.reject(new Error(`${variant}: the websocket service is not ready`));
  const requestId: string = crypto.randomUUID();
  return requestResponse<Answer>({
    request: { [variant]: { request_id: requestId, ...body } },
    requestId,
    sendRequest: (request: unknown, id?: string): Promise<void> => send(request as Message, id),
    timeoutMs,
    operationName: variant,
    matcher: {
      matchSuccess: (m: Message): Answer | undefined => answerTo(m, requestId),
      matchFailure: (): undefined => undefined,
    },
  });
}

/** What the notification `variant` in `message` carries for session `cid` (CID-routed); null for anything else. */
export function notifiedFor(message: Message, variant: string, cid: bigint): object | null {
  const outer: Message = (message.Response as Message | undefined) ?? message;
  const body: unknown = outer[variant];
  if (typeof body !== 'object' || body === null) return null;
  return (body as { cid?: unknown }).cid === cid ? body : null;
}

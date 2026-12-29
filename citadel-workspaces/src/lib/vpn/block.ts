/**
 * The kill switch's block as a page with no signed-in account may see and end it (`GetVpnBlock`,
 * `EndVpnBlock`). A refusal resolves with its reason; a timeout or a lost socket rejects.
 */
import type { VpnBlock, VpnBlockFailure } from 'citadel-internal-service-wasm-client';
import { requestResponse } from '../websocket/request-response';
import { answerTo, conversationSender, type RequestSender } from '../agent-conversations/sender';
import { TIMEOUT } from '../timeout-constants';
import { withNulls } from './from-client';

export type BlockAnswer = { ok: true; block: VpnBlock } | { ok: false; failure: VpnBlockFailure };

function blockAnswerTo(message: Record<string, unknown>, requestId: string): BlockAnswer | undefined {
  const block: Record<string, unknown> | undefined = answerTo(message, 'VpnBlock', requestId);
  if (block !== undefined) return { ok: true, block: withNulls(block) as VpnBlock };
  const failure: Record<string, unknown> | undefined = answerTo(message, 'VpnBlockFailure', requestId);
  return failure === undefined ? undefined : { ok: false, failure: withNulls(failure) as VpnBlockFailure };
}

function ask(variant: 'GetVpnBlock' | 'EndVpnBlock', timeoutMs: number): Promise<BlockAnswer> {
  const send: RequestSender | null = conversationSender();
  if (!send) return Promise.reject(new Error(`${variant}: the websocket service is not ready`));
  const requestId: string = crypto.randomUUID();
  return requestResponse<BlockAnswer>({
    request: { [variant]: { request_id: requestId } },
    requestId,
    sendRequest: (request: unknown, id?: string): Promise<void> => send(request as Record<string, unknown>, id),
    timeoutMs,
    operationName: variant,
    matcher: {
      matchSuccess: (m: Record<string, unknown>): BlockAnswer | undefined => blockAnswerTo(m, requestId),
      matchFailure: (): undefined => undefined,
    },
  });
}

export const readBlock = (): Promise<BlockAnswer> => ask('GetVpnBlock', TIMEOUT.LOCALDB_REQUEST_MS);

export const endBlock = (): Promise<BlockAnswer> => ask('EndVpnBlock', TIMEOUT.VPN_OFF_MS);

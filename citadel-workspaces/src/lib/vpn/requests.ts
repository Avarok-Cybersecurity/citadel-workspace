/**
 * This account's VPN on this agent: read with `GetVpnSettings`, changed with `SetVpnSettings` and
 * acted on with `VpnAct` (pause, resume, continue, the helper's step, consent), for
 * the signed-in session `cid`, which only its own windows may ask about (a window not attached is
 * answered `NotYourSession`). Each is answered with the whole view, or a refusal with its reason;
 * the reason decides what the page says, so a refusal resolves as an answer rather than an error.
 * A timeout or a lost socket still rejects.
 */
import type { VpnAction, VpnFailureReason, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { requestResponse } from '../websocket/request-response';
import { answerTo, conversationSender, type RequestSender } from '../agent-conversations/sender';
import { TIMEOUT } from '../timeout-constants';
import { vpnViewFrom } from './from-client';

export type VpnAnswer = { ok: true; view: VpnView } | { ok: false; reason: VpnFailureReason };

/** The answer `message` carries to `requestId`, if it is one. */
export function vpnAnswerTo(message: Record<string, unknown>, requestId: string): VpnAnswer | undefined {
  const view: Record<string, unknown> | undefined = answerTo(message, 'VpnSettings', requestId);
  if (view !== undefined) return { ok: true, view: vpnViewFrom(view) };
  const failed: Record<string, unknown> | undefined = answerTo(message, 'VpnSettingsFailure', requestId);
  return failed === undefined ? undefined : { ok: false, reason: failed.reason as VpnFailureReason };
}

function ask(variant: 'GetVpnSettings' | 'SetVpnSettings' | 'VpnAct', body: Record<string, unknown>, timeoutMs: number): Promise<VpnAnswer> {
  const send: RequestSender | null = conversationSender();
  if (!send) return Promise.reject(new Error(`${variant}: the websocket service is not ready`));
  const requestId: string = crypto.randomUUID();
  return requestResponse<VpnAnswer>({
    request: { [variant]: { request_id: requestId, ...body } },
    requestId,
    sendRequest: (request: unknown, id?: string): Promise<void> => send(request as Record<string, unknown>, id),
    timeoutMs,
    operationName: variant,
    matcher: {
      matchSuccess: (m: Record<string, unknown>): VpnAnswer | undefined => vpnAnswerTo(m, requestId),
      matchFailure: (): undefined => undefined,
    },
  });
}

export function readVpn(cid: bigint): Promise<VpnAnswer> {
  return ask('GetVpnSettings', { cid }, TIMEOUT.LOCALDB_REQUEST_MS);
}

/** Saves and applies `settings` at once; resolves with the view the agent then holds. */
export function saveVpn(cid: bigint, settings: VpnSettings): Promise<VpnAnswer> {
  return ask('SetVpnSettings', { cid, settings }, TIMEOUT.LOCALDB_REQUEST_MS);
}

/** One action; resolves with the view the agent then holds. */
export function actVpn(cid: bigint, action: VpnAction): Promise<VpnAnswer> {
  return ask('VpnAct', { cid, action }, action === 'PrepareHelper' ? TIMEOUT.ADMIN_PROMPT_MS : TIMEOUT.LOCALDB_REQUEST_MS);
}

/** The view a `VpnNotification` carries for session `cid` (CID-routed); null for anything else. */
export function vpnNotificationFor(message: Record<string, unknown>, cid: bigint): VpnView | null {
  const outer: Record<string, unknown> = (message.Response as Record<string, unknown> | undefined) ?? message;
  const body: unknown = outer.VpnNotification;
  if (typeof body !== 'object' || body === null) return null;
  return (body as { cid?: unknown }).cid === cid ? vpnViewFrom(body) : null;
}

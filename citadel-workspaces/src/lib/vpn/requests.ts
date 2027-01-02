/**
 * This account's VPN on this agent: read with `GetVpnSettings`, changed with `SetVpnSettings` and
 * acted on with `VpnAct` (pause, resume, continue, the helper's step, consent), for
 * the signed-in session `cid`, which only its own windows may ask about (a window not attached is
 * answered `NotYourSession`). Each is answered with the whole view, or a refusal with its reason;
 * the reason decides what the page says, so a refusal resolves as an answer rather than an error.
 * A timeout or a lost socket still rejects.
 */
import type { VpnAction, VpnFailureReason, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { answerTo } from '../agent-conversations/sender';
import { TIMEOUT } from '../timeout-constants';
import { askAgent, notifiedFor } from './ask';
import { vpnViewFrom } from './from-client';

export type VpnAnswer = { ok: true; view: VpnView } | { ok: false; reason: VpnFailureReason };

/** The answer `message` carries to `requestId`, if it is one. */
export function vpnAnswerTo(message: Record<string, unknown>, requestId: string): VpnAnswer | undefined {
  const view: Record<string, unknown> | undefined = answerTo(message, 'VpnSettings', requestId);
  if (view !== undefined) return { ok: true, view: vpnViewFrom(view) };
  const failed: Record<string, unknown> | undefined = answerTo(message, 'VpnSettingsFailure', requestId);
  return failed === undefined ? undefined : { ok: false, reason: failed.reason as VpnFailureReason };
}

const ask = (variant: 'GetVpnSettings' | 'SetVpnSettings' | 'VpnAct', body: Record<string, unknown>, timeoutMs: number): Promise<VpnAnswer> =>
  askAgent(variant, body, timeoutMs, vpnAnswerTo);

export function readVpn(cid: bigint): Promise<VpnAnswer> {
  return ask('GetVpnSettings', { cid }, TIMEOUT.VPN_REQUEST_MS);
}

/** Saves and applies `settings` at once; resolves with the view the agent then holds. */
export function saveVpn(cid: bigint, settings: VpnSettings): Promise<VpnAnswer> {
  return ask('SetVpnSettings', { cid, settings }, TIMEOUT.VPN_OFF_MS);
}

/** One action; resolves with the view the agent then holds. */
export function actVpn(cid: bigint, action: VpnAction): Promise<VpnAnswer> {
  return ask('VpnAct', { cid, action }, action === 'PrepareHelper' ? TIMEOUT.ADMIN_PROMPT_MS : TIMEOUT.VPN_REQUEST_MS);
}

/** The view a `VpnNotification` carries for session `cid` (CID-routed); null for anything else. */
export function vpnNotificationFor(message: Record<string, unknown>, cid: bigint): VpnView | null {
  const body: object | null = notifiedFor(message, 'VpnNotification', cid);
  return body === null ? null : vpnViewFrom(body);
}

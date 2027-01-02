/**
 * Lending this computer's connection to others of the workspace, as this account chose it: read with
 * `GetVpnOffer`, saved whole with `SetVpnOffer`, each answered with the whole view or a refusal.
 */
import type { VpnOffer, VpnOfferRefusal, VpnOfferView } from 'citadel-internal-service-wasm-client';
import { answerTo } from '../agent-conversations/sender';
import { TIMEOUT } from '../timeout-constants';
import { askAgent, notifiedFor } from './ask';
import { withNulls } from './from-client';

export type OfferAnswer = { ok: true; view: VpnOfferView } | { ok: false; reason: VpnOfferRefusal };

function offerAnswerTo(message: Record<string, unknown>, requestId: string): OfferAnswer | undefined {
  const view: Record<string, unknown> | undefined = answerTo(message, 'VpnOffer', requestId);
  if (view !== undefined) return { ok: true, view: withNulls(view) as VpnOfferView };
  const failed: Record<string, unknown> | undefined = answerTo(message, 'VpnOfferFailure', requestId);
  return failed === undefined ? undefined : { ok: false, reason: failed.reason as VpnOfferRefusal };
}

export function readOffer(cid: bigint): Promise<OfferAnswer> {
  return askAgent('GetVpnOffer', { cid }, TIMEOUT.VPN_REQUEST_MS, offerAnswerTo);
}

export function saveOffer(cid: bigint, offer: VpnOffer): Promise<OfferAnswer> {
  return askAgent('SetVpnOffer', { cid, offer }, TIMEOUT.VPN_OFF_MS, offerAnswerTo);
}

export function offerNotificationFor(message: Record<string, unknown>, cid: bigint): VpnOfferView | null {
  const body: object | null = notifiedFor(message, 'VpnOfferNotification', cid);
  return body === null ? null : (withNulls(body) as VpnOfferView);
}

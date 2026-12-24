/**
 * The agent's side of GetVpnSettings and SetVpnSettings, for the section's tests: every request is
 * recorded and answered as the agent would, with the generated VpnView shape. The real request,
 * response and notification code runs; only the socket is replaced (registerConversationSender is
 * the seam the app itself installs).
 */
import type { VpnFailureReason, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { act } from '@testing-library/react';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';

export type Asked = Array<[string, Record<string, unknown>]>;

export interface FakeVpnAgent {
  holds: VpnView;
  /** Every Get is refused with this (today's agent answers NotBuilt). */
  refuseReads?: VpnFailureReason;
  refuseSets?: VpnFailureReason;
  /** What a Set answers with, from the settings it was given; by default the view with them held. */
  onSet?: (settings: VpnSettings, held: VpnView) => VpnView;
}

export function fakeVpnAgent(opts: FakeVpnAgent): Asked {
  const asked: Asked = [];
  let held: VpnView = opts.holds;
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, Record<string, unknown>];
    asked.push([variant, body]);
    const refuse = (reason: VpnFailureReason): Record<string, unknown> => ({ VpnSettingsFailure: { cid: body.cid, request_id: body.request_id, reason } });
    let answer: Record<string, unknown>;
    if (variant === 'GetVpnSettings') {
      answer = opts.refuseReads !== undefined ? refuse(opts.refuseReads) : { VpnSettings: { ...held, request_id: body.request_id } };
    } else if (opts.refuseSets !== undefined) {
      answer = refuse(opts.refuseSets);
    } else {
      const settings: VpnSettings = body.settings as VpnSettings;
      held = opts.onSet ? opts.onSet(settings, held) : { ...held, settings };
      answer = { VpnSettings: { ...held, request_id: body.request_id } };
    }
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', answer); });
  });
  return asked;
}

/** The settings the last SetVpnSettings carried. */
export function lastSet(asked: Asked): VpnSettings | undefined {
  return asked.filter(([v]: [string, Record<string, unknown>]): boolean => v === 'SetVpnSettings').at(-1)?.[1].settings as VpnSettings | undefined;
}

/** The agent tells every window of the session that the tunnel changed. */
export function notify(view: VpnView): void {
  act((): void => { eventEmitter.emit('websocket-message', { VpnNotification: { ...view, request_id: null } }); });
}

export const signedIn = async (): Promise<bigint | null> => SESSION;

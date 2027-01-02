/**
 * The agent's side of GetVpnSettings, SetVpnSettings and VpnAct, for the section's tests: every
 * request is recorded and answered as the agent would, with the generated VpnView shape. An act
 * records what the agent records: consent to the workspace, a person or a server's records, the choice of records, a new server allowed. The real request,
 * response and notification code runs; only the socket is replaced (registerConversationSender is
 * the seam the app itself installs).
 */
import type { VpnAction, VpnFailureReason, VpnOfferedServer, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { act } from '@testing-library/react';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { asTheClientGives } from '@/lib/vpn/__tests__/client-shape';
import { SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';

export type Asked = Array<[string, Record<string, unknown>]>;

export interface FakeVpnAgent {
  holds: VpnView;
  /** Every Get is refused with this (today's agent answers NotBuilt). */
  refuseReads?: VpnFailureReason;
  refuseSets?: VpnFailureReason;
  /** What a Set answers with, from the settings it was given; by default the view with them held. */
  onSet?: (settings: VpnSettings, held: VpnView) => VpnView;
  refuseActs?: VpnFailureReason;
}

/** What the agent records for an act; the tunnel actions (pause, resume, ...) change nothing here. */
function recorded(action: VpnAction, held: VpnView): VpnView {
  const each = (change: (s: VpnOfferedServer) => VpnOfferedServer): VpnView => ({ ...held, offered: held.offered.map(change) });
  if (action === 'AgreeWorkspace') return { ...held, workspace_agreed: true };
  if (action === 'WithdrawWorkspace') return { ...held, workspace_agreed: false };
  if (typeof action !== 'object') return held;
  if ('AgreePerson' in action) return each((s: VpnOfferedServer): VpnOfferedServer => (s.cid === action.AgreePerson.cid ? { ...s, agreed: true, records_due: null } : s));
  if ('AgreeRecords' in action) return each((s: VpnOfferedServer): VpnOfferedServer => (s.cid === action.AgreeRecords.cid ? { ...s, records_due: null } : s));
  if ('ChooseRecords' in action) {
    const { choice, agree_to } = action.ChooseRecords;
    const chosen: VpnView = each((s: VpnOfferedServer): VpnOfferedServer => {
      const kept: boolean = choice === 'On' || (choice === 'ServerSetting' && s.states.on);
      return { ...s, records: kept ? { Connections: { days: s.states.days } } : 'Counts', records_due: kept && s.cid !== agree_to?.cid ? s.states.days : null };
    });
    return { ...chosen, records: { ...held.records, choice } };
  }
  if ('WithdrawPerson' in action) return each((s: VpnOfferedServer): VpnOfferedServer => (s.cid === action.WithdrawPerson.cid ? { ...s, agreed: false } : s));
  if ('AcknowledgeNewServer' in action) return each((s: VpnOfferedServer): VpnOfferedServer => (s.cid === action.AcknowledgeNewServer.cid ? { ...s, new_since_agreed: false } : s));
  return held;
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
    } else if (variant === 'VpnAct') {
      held = opts.refuseActs !== undefined ? held : recorded(body.action as VpnAction, held);
      answer = opts.refuseActs !== undefined ? refuse(opts.refuseActs) : { VpnSettings: { ...held, request_id: body.request_id } };
    } else if (opts.refuseSets !== undefined) {
      answer = refuse(opts.refuseSets);
    } else {
      const settings: VpnSettings = body.settings as VpnSettings;
      held = opts.onSet ? opts.onSet(settings, held) : { ...held, settings };
      answer = { VpnSettings: { ...held, request_id: body.request_id } };
    }
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', asTheClientGives(answer)); });
  });
  return asked;
}

/** The settings the last SetVpnSettings carried. */
export function lastSet(asked: Asked): VpnSettings | undefined {
  return asked.filter(([v]: [string, Record<string, unknown>]): boolean => v === 'SetVpnSettings').at(-1)?.[1].settings as VpnSettings | undefined;
}

/** The actions every VpnAct carried, in order. */
export function acts(asked: Asked): VpnAction[] {
  return asked.filter(([v]: [string, Record<string, unknown>]): boolean => v === 'VpnAct').map(([, body]: [string, Record<string, unknown>]): VpnAction => body.action as VpnAction);
}

/** The agent tells every window of the session that the tunnel changed. */
export function notify(view: VpnView): void {
  act((): void => { eventEmitter.emit('websocket-message', asTheClientGives({ VpnNotification: { ...view, request_id: null } })); });
}

export const signedIn = async (): Promise<bigint | null> => SESSION;

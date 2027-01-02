/** "Off" is a VPN the person turned off. Every other end says "Stopped", or "Blocked" while the rules hold. */
import { describe, expect, it } from 'vitest';
import type { VpnStopReason } from 'citadel-internal-service-wasm-client';
import { describeState, type StateAction, type StateContext, type StateLine } from '../state';
import { connectedView, FRANKFURT, offView } from './vpn-view-fixtures';

const ctx: StateContext = { workspace: 'Tidewater Labs', noServerVpn: null, nowMs: 0, receivedAtMs: 0, rttMs: null, onlyNetworks: false };
const ended = (why: VpnStopReason, blocking: boolean | null, over: Partial<StateContext> = {}): StateLine =>
  describeState({ ...connectedView().status, state: { Stopped: why }, server: FRANKFURT.cid, blocking }, connectedView().offered, { ...ctx, ...over });

/** Every kind of end there is, with what it offers once nothing is blocked. */
const ENDS: Readonly<Record<VpnStopReason, readonly StateAction[]>> = {
  NoLongerOffered: ['choose-another'],
  NoDatagramPath: ['try-again'],
  PathTooNarrow: ['try-again'],
  NotForYou: ['turn-off'],
  RelayRuleClosed: ['choose-another'],
  WorkspaceAway: ['try-again'],
  ServerHasNoVpn: ['choose-another'],
  CouldNotStart: ['try-again'],
  ExitStopped: ['choose-another'],
  HelperRefused: ['try-again'],
  GrantUnusable: ['choose-another'],
  WouldLoop: ['choose-another'],
  WorkspaceTooOld: ['choose-another'],
  ServerTooOld: ['choose-another'],
  ServerChanged: ['choose-another'],
  KeepsMoreRecords: ['records-off', 'choose-another', 'turn-off'],
  CannotRecord: ['records-off', 'choose-another', 'turn-off'],
  AgentSilent: ['try-again', 'turn-off'],
  WorkspaceKeyChanged: ['turn-off'],
  NothingInForce: ['try-again'],
};
const KINDS: readonly VpnStopReason[] = Object.keys(ENDS) as VpnStopReason[];

describe('how a VPN that ended is named', () => {
  it.each(KINDS)('%s, with nothing blocked: Stopped', (why: VpnStopReason) => {
    expect(ended(why, false)).toMatchObject({ pill: 'Stopped', tone: 'bad', actions: ENDS[why] });
  });

  it.each(KINDS)('%s, with no word on a block: Stopped, and it can be turned off', (why: VpnStopReason) => {
    const { pill, actions }: StateLine = ended(why, null);
    expect(pill).toBe('Stopped');
    expect([...actions].sort()).toEqual([...new Set<StateAction>(['turn-off', ...ENDS[why]])].sort());
  });

  // Only a VPN without the kill switch ends when the agent goes silent, so that one is never Blocked.
  it.each(KINDS.filter((why: VpnStopReason): boolean => why !== 'AgentSilent'))('%s, with the rules in force: Blocked', (why: VpnStopReason) => {
    expect(ended(why, true).pill).toBe('Blocked');
  });

  it('a server without VPN is named instead of the relay rule, and is Stopped too', () => {
    expect(ended('RelayRuleClosed', false, { noServerVpn: 'This server has no VPN.' })).toEqual({ pill: 'Stopped', tone: 'bad', sentence: 'This server has no VPN.', actions: [] });
  });

  it('turned off by the person: Off', () => {
    expect(describeState(offView().status, offView().offered, ctx).pill).toBe('Off');
  });
});

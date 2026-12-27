/** The sentence for each reason a VPN stopped or waits, as the person reads it. */
import { describe, expect, it } from 'vitest';
import type { VpnRetryReason, VpnState, VpnStopReason } from 'citadel-internal-service-wasm-client';
import { describeState } from '../state';
import { connectedView, FRANKFURT } from './vpn-view-fixtures';

const says = (state: VpnState, blocking: boolean | null = null, onlyNetworks: boolean = false): string | null =>
  describeState({ ...connectedView().status, state, server: FRANKFURT.cid, blocking }, connectedView().offered, {
    workspace: 'Tidewater Labs', noServerVpn: null, nowMs: 0, receivedAtMs: 0, rttMs: null, holdSecs: 600, onlyNetworks,
  }).sentence;
const waits = (because: VpnRetryReason): VpnState => ({ Reconnecting: { attempt: 1, next_try_ms: 5_000, because } });

const UNREAD: string = "because Citadel couldn't read the server key saved for this account, so it couldn't confirm the server. Your account is still on this device.";

describe('each reason is said in full', () => {
  it.each<[VpnStopReason, string]>([
    ['PathTooNarrow', "This network cannot carry the VPN's packets whole."],
    ['ServerHasNoVpn', "Tidewater Labs's server has no VPN."],
    ['ExitStopped', 'Frankfurt stopped providing VPN.'],
    ['HelperRefused', 'VPN support on this computer refused the connection.'],
    ['GrantUnusable', 'This computer cannot use the addresses Frankfurt gave it.'],
    ['ServerChanged', "This server's details changed. Ask your workspace admin."],
    ['WorkspaceKeyUnreadable', `The VPN stopped, ${UNREAD} Your traffic leaves without the VPN.`],
  ])('stopped: %s', (why: VpnStopReason, sentence: string) => {
    expect(says({ Stopped: why }, false)).toBe(sentence);
  });

  it.each<[VpnRetryReason, string]>([
    ['ServerAway', 'Reconnecting to your workspace. The VPN comes back on its own.'],
    ['HelperLost', 'VPN support on this computer stopped. The VPN comes back once it answers.'],
    ['ServerKeyUnreadable', `The VPN is waiting, ${UNREAD}`],
  ])('waiting: %s', (because: VpnRetryReason, sentence: string) => {
    expect(says(waits(because))).toBe(sentence);
  });

  it('with only the chosen networks going through it, the traffic named is theirs', () => {
    expect(says({ Stopped: 'WorkspaceKeyUnreadable' }, false, true)).toBe(`The VPN stopped, ${UNREAD} Traffic for the networks you chose leaves without the VPN.`);
  });
});

import { describe, expect, it } from 'vitest';
import type { VpnState } from 'citadel-internal-service-wasm-client';
import { describeState, type StateLine } from '../state';
import { connectedView, FRANKFURT } from './vpn-view-fixtures';

const say = (state: VpnState, blocking: boolean | null, onlyNetworks: boolean = false): StateLine =>
  describeState({ ...connectedView().status, state, server: FRANKFURT.cid, blocking }, connectedView().offered, {
    workspace: 'Tidewater Labs', noServerVpn: null, nowMs: 0, receivedAtMs: 0, rttMs: null, holdSecs: 600, onlyNetworks,
  });
const waits = (because: 'ServerNotConfirmed' | 'ServerKeyUnreadable'): VpnState => ({ Reconnecting: { attempt: 0, next_try_ms: 0, because } });
const CHANGED: VpnState = { Stopped: 'WorkspaceKeyChanged' };
const EACH: readonly VpnState[] = [waits('ServerNotConfirmed'), waits('ServerKeyUnreadable'), CHANGED, { Stopped: 'WorkspaceNotConfirmed' }, { Stopped: 'WorkspaceKeyUnreadable' }];

describe('a server that answers and is not known to be the workspace\'s', () => {
  it('another key: who to check with, and no try is offered', () => {
    const check: string = 'Its server presented a different key than the one this account knows. Check with the person who runs Tidewater Labs before you turn the VPN on again.';
    expect(say(CHANGED, true)).toEqual({
      pill: 'Blocked', tone: 'bad', actions: ['turn-off'],
      sentence: `Tidewater Labs's key changed, so the VPN stopped and internet is blocked. ${check}`,
    });
    expect(say(CHANGED, false)).toEqual({
      pill: 'Stopped', tone: 'bad', actions: ['turn-off'],
      sentence: `Tidewater Labs's key changed, so the VPN stopped. Your traffic leaves without the VPN. ${check}`,
    });
  });

  it('one that names no key is waited for, and says what happens until then', () => {
    const asks: string = 'The VPN is waiting for Tidewater Labs\'s server to confirm that it is the right one.';
    expect(say(waits('ServerNotConfirmed'), true).sentence).toBe(`${asks} Internet is blocked until then.`);
    expect(say(waits('ServerNotConfirmed'), false).sentence).toBe(`${asks} Until then, your traffic leaves without the VPN.`);
    expect(say({ Stopped: 'WorkspaceNotConfirmed' }, false).sentence).toBe(
      'Tidewater Labs\'s server didn\'t confirm that it is the right one for 10 minutes, so the VPN stopped. Your traffic leaves without the VPN.');
  });

  it('each can be turned off, names blocking only where the agent says so, and calls no server confirmed', () => {
    for (const state of EACH) {
      expect(say(state, null).actions).toContain('turn-off');
      expect(say(state, null).sentence).not.toMatch(/is blocked|are blocked|leaves without/);
      expect(say(state, true).sentence).toMatch(/internet is blocked/i);
      expect(say(state, true, true).sentence).toMatch(/the networks you chose are blocked/i);
      expect(say(state, false).sentence).toMatch(/traffic leaves without the VPN/i);
      expect(say(state, false).sentence).not.toMatch(/compare|verified|is confirmed/i);
    }
  });
});

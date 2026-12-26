import { describe, expect, it } from 'vitest';
import type { VpnState } from 'citadel-internal-service-wasm-client';
import { agentActionFor, describeState, type StateContext, type StateLine } from '../state';
import { connectedView, FRANKFURT, LISBON, offView } from './vpn-view-fixtures';

const ctx = (over: Partial<StateContext> = {}): StateContext => ({ workspace: 'Tidewater Labs', noServerVpn: null, nowMs: 1_000_000, receivedAtMs: 1_000_000, ...over });
const line = (state: VpnState, over: Partial<StateContext> = {}, server: bigint | null = FRANKFURT.cid): StateLine =>
  describeState({ ...connectedView().status, state, server }, connectedView().offered, ctx(over));

describe('each action the row offers is one request', () => {
  it('Pause is five minutes, Resume, Continue and the system step are agent actions; the rest are settings', () => {
    expect(agentActionFor('pause')).toEqual({ Pause: { seconds: 300 } });
    expect(agentActionFor('resume')).toBe('Resume');
    expect(agentActionFor('continue')).toBe('ContinueDespiteOverlap');
    expect(agentActionFor('open-system-settings')).toBe('PrepareHelper');
    for (const a of ['turn-off', 'cancel', 'try-again', 'choose-another'] as const) expect(agentActionFor(a)).toBeNull();
  });
});

describe('the VPN switch row says one pill, one sentence and the actions a request carries (10 §10.4)', () => {
  it('Off says nothing at all', () => {
    expect(describeState(offView().status, offView().offered, ctx())).toEqual({ pill: null, tone: 'neutral', sentence: null, actions: [] });
  });

  it('Connected names the server and the measured round trip, and only a measured one', () => {
    expect(line('Connected')).toMatchObject({ pill: 'Connected', tone: 'good', sentence: 'Through Frankfurt. 23 ms.' });
    const unmeasured: StateLine = describeState({ ...connectedView().status, rtt_ms: null }, connectedView().offered, ctx());
    expect(unmeasured.sentence).toBe('Through Frankfurt.');
  });

  it('Connecting offers Cancel', () => {
    expect(line('Connecting')).toEqual({ pill: 'Connecting…', tone: 'neutral', sentence: 'Connecting to Frankfurt.', actions: ['cancel'] });
  });

  it('Reconnecting counts the attempt and the seconds to the next try, rounded up', () => {
    expect(line({ Reconnecting: { attempt: 3, next_try_ms: 7_200 } })).toEqual({
      pill: 'Reconnecting…', tone: 'warn', sentence: 'Reconnecting (attempt 3, next try in 8s). Internet is paused.', actions: ['turn-off'],
    });
  });

  it('the next try counts from when the view arrived, not from each render', () => {
    const at = (nowMs: number): string | null => line({ Reconnecting: { attempt: 2, next_try_ms: 8_000 } }, { receivedAtMs: 1_000_000, nowMs }).sentence;
    expect(at(1_000_000)).toContain('next try in 8s');
    expect(at(1_005_000)).toContain('next try in 3s');
    expect(at(1_020_000)).toContain('next try in 0s');
  });

  it('Changing server names the one that stopped and the next', () => {
    expect(line({ ChangingServer: { next: LISBON.cid } }).sentence).toBe('Frankfurt stopped. Trying Lisbon.');
    expect(line({ ChangingServer: { next: 777n } }).sentence).toBe('Frankfurt stopped. Trying another server.');
  });

  it('Blocked says internet is blocked and offers Turn VPN off and a pause', () => {
    expect(line('Blocked')).toEqual({ pill: 'Blocked', tone: 'bad', sentence: 'Internet is blocked until the VPN reconnects.', actions: ['turn-off', 'pause'] });
  });

  it('Paused counts down in minutes and seconds to the agent\'s Unix time', () => {
    expect(line({ Paused: { until_ms: 1_252_000n } })).toEqual({ pill: 'Paused 4:12', tone: 'warn', sentence: 'VPN and blocking are paused.', actions: ['resume'] });
    expect(line({ Paused: { until_ms: 999_000n } }).pill).toBe('Paused 0:00');
  });

  it('access removed is Blocked, names the workspace, and is only turned off, never retried', () => {
    expect(line({ Stopped: 'NotForYou' })).toEqual({ pill: 'Blocked', tone: 'bad', sentence: 'Tidewater Labs no longer gives your role VPN access.', actions: ['turn-off'] });
  });

  it('a workspace that keeps VPN off relays says so at once, and offers another server', () => {
    expect(line({ Stopped: 'RelayRuleClosed' })).toEqual({
      pill: 'Off', tone: 'bad', sentence: 'Only a relay reaches Frankfurt, and Tidewater Labs does not send VPN through relays.', actions: ['choose-another'],
    });
  });

  it("a route's relay that cannot carry VPN is said instead of the attempt count, with only Turn VPN off", () => {
    expect(line({ Reconnecting: { attempt: 4, next_try_ms: 2_000, because: 'RelayMayNotCarry' } })).toEqual({
      pill: 'Reconnecting…', tone: 'warn', sentence: 'The relay that reaches Frankfurt right now cannot carry VPN.', actions: ['turn-off'],
    });
    expect(line({ Reconnecting: { attempt: 4, next_try_ms: 2_000, because: null } }).sentence).toMatch(/^Reconnecting \(attempt 4/);
  });

  it('a volunteer who turned VPN relay off is said while the tunnel waits for them', () => {
    expect(line({ Reconnecting: { attempt: 2, next_try_ms: 2_000, because: 'VolunteerNotRelaying' } })).toEqual({
      pill: 'Reconnecting…', tone: 'warn', sentence: 'The member relaying to Frankfurt has turned VPN relay off.', actions: ['turn-off'],
    });
  });

  it('Stopped by the server says why and offers another server', () => {
    expect(line({ Stopped: 'NoLongerOffered' })).toEqual({ pill: 'Off', tone: 'bad', sentence: 'Frankfurt is not available right now.', actions: ['choose-another'] });
    expect(line({ Stopped: 'WorkspaceAway' })).toMatchObject({ sentence: expect.stringContaining('could not be reached for too long'), actions: ['try-again'] });
    expect(line({ Stopped: 'ExitUnreachable' })).toMatchObject({ sentence: expect.stringContaining('Frankfurt could not be reached for too long'), actions: ['try-again'] });
    expect(line({ Stopped: 'NoDatagramPath' })).toMatchObject({ sentence: 'This network blocks the kind of connection the VPN needs.', actions: ['try-again'] });
  });

  it('Limited, waiting for permission, a sign-in network and an overlap each say their sentence', () => {
    expect(line('Limited')).toMatchObject({ pill: 'Limited', sentence: "You have reached Frankfurt's limit.", actions: ['choose-another'] });
    expect(line('WaitingForPermission')).toMatchObject({ pill: 'Waiting', sentence: 'Approve Citadel in System Settings to continue.', actions: ['open-system-settings'] });
    expect(line('NetworkNeedsSignIn')).toMatchObject({ pill: 'Waiting', sentence: 'This network needs you to sign in first.', actions: ['pause'] });
    expect(line('AddressOverlap')).toMatchObject({ sentence: "Frankfurt's addresses overlap with your local network. Some local devices may be unreachable.", actions: ['continue', 'cancel'] });
  });

  it('a server not in the offered list, or none, is "a server", never a guessed name', () => {
    expect(line('Connected', {}, 999n).sentence).toBe('Through a server. 23 ms.');
    expect(line('Connecting', {}, null).sentence).toBe('Connecting to a server.');
  });

  it('never says "anonymous", "exit node" or "hop"', () => {
    const states: VpnState[] = ['Off', 'WaitingForPermission', 'Connecting', 'Connected', 'Blocked', 'Limited', 'NetworkNeedsSignIn', 'AddressOverlap',
      { Reconnecting: { attempt: 1, next_try_ms: 1000 } }, { ChangingServer: { next: LISBON.cid } }, { Paused: { until_ms: 0n } },
      { Stopped: 'NoLongerOffered' }, { Stopped: 'NoDatagramPath' }, { Stopped: 'PathTooNarrow' }, { Stopped: 'NotForYou' }, { Stopped: 'RelayRuleClosed' }, { Stopped: 'WorkspaceAway' }, { Stopped: 'ExitUnreachable' },
      { Reconnecting: { attempt: 1, next_try_ms: 1000, because: 'RelayMayNotCarry' } },
      { Reconnecting: { attempt: 1, next_try_ms: 1000, because: 'VolunteerNotRelaying' } }];
    for (const s of states) expect(JSON.stringify(line(s))).not.toMatch(/anonymous|exit node|\bhop\b/i);
  });
});

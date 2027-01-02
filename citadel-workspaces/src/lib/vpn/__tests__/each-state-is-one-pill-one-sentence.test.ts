import { describe, expect, it } from 'vitest';
import type { VpnOfferedServer, VpnState } from 'citadel-internal-service-wasm-client';
import { agentActionFor, describeState, recordsWaiting, type StateContext, type StateLine } from '../state';
import { connectedView, FRANKFURT, LISBON, offView } from './vpn-view-fixtures';

const ctx = (over: Partial<StateContext> = {}): StateContext => ({ workspace: 'Tidewater Labs', noServerVpn: null, nowMs: 1_000_000, receivedAtMs: 1_000_000, rttMs: 23, onlyNetworks: false, ...over });
const line = (state: VpnState, over: Partial<StateContext> = {}, server: bigint | null = FRANKFURT.cid, blocking?: boolean | null): StateLine =>
  describeState({ ...connectedView().status, state, server, blocking }, connectedView().offered, ctx(over));
const blocked = (state: VpnState): StateLine => line(state, {}, FRANKFURT.cid, true);
/** The helper confirmed that nothing is blocked. */
const open = (state: VpnState): StateLine => line(state, {}, FRANKFURT.cid, false);

describe('each action the row offers is one request', () => {
  it('Pause is five minutes, Resume, Continue and the system step are agent actions; the rest are settings', () => {
    expect(agentActionFor('pause', null)).toEqual({ Pause: { seconds: 300 } });
    expect(agentActionFor('resume', null)).toBe('Resume');
    expect(agentActionFor('continue', null)).toBe('ContinueDespiteOverlap');
    expect(agentActionFor('open-system-settings', null)).toBe('PrepareHelper');
    for (const a of ['turn-off', 'cancel', 'try-again', 'choose-another'] as const) expect(agentActionFor(a, null)).toBeNull();
  });

  it('records: turned off for every server, or agreed to for the one that waits for it', () => {
    const due: VpnOfferedServer = { ...FRANKFURT, records: { Connections: { days: 30 } }, states: { on: true, days: 30 }, records_due: 30 };
    expect(agentActionFor('records-off', null)).toEqual({ ChooseRecords: { choice: 'Off', agree_to: null } });
    expect(agentActionFor('keep-using', recordsWaiting(connectedView().status, [due]))).toEqual({ AgreeRecords: { cid: FRANKFURT.cid, days: 30 } });
    expect(recordsWaiting(connectedView().status, [FRANKFURT])).toBeNull();
  });
});

describe('the VPN switch row says one pill, one sentence and the actions a request carries (10 §10.4)', () => {
  it('Off says nothing at all', () => {
    expect(describeState(offView().status, offView().offered, ctx())).toEqual({ pill: 'Off', tone: 'neutral', sentence: null, actions: [] });
  });

  it('Connected names the server and the measured round trip, and only a measured one', () => {
    expect(line('Connected')).toMatchObject({ pill: 'Connected', tone: 'good', sentence: 'Through Frankfurt. 23 ms.' });
    const unmeasured: StateLine = describeState(connectedView().status, connectedView().offered, ctx({ rttMs: null }));
    expect(unmeasured.sentence).toBe('Through Frankfurt.');
  });

  it('Connecting offers Cancel', () => {
    expect(line('Connecting')).toEqual({ pill: 'Connecting…', tone: 'neutral', sentence: 'Connecting to Frankfurt.', actions: ['cancel'] });
  });

  it('Reconnecting counts the attempt and the seconds to the next try, rounded up', () => {
    const third: VpnState = { Reconnecting: { attempt: 3, next_try_ms: 7_200 } };
    expect(blocked(third)).toEqual({
      pill: 'Reconnecting…', tone: 'warn', sentence: 'Reconnecting (attempt 3, next try in 8s). Internet is paused.', actions: ['turn-off'],
    });
    // A first start, or the kill switch off: the helper has no block.
    expect(line(third, {}, FRANKFURT.cid, false).sentence).toBe('Reconnecting (attempt 3, next try in 8s). Nothing is blocked meanwhile.');
    const unchecked: VpnState = { Reconnecting: { attempt: 3, next_try_ms: 7_200, because: 'CouldNotCheck' } };
    expect(line(unchecked, {}, FRANKFURT.cid, false).sentence).toBe('Frankfurt could not check your access right now. Nothing is blocked meanwhile.');
    // A helper that did not say, an older agent: no claim either way.
    for (const blocking of [null, undefined]) {
      expect(line(third, {}, FRANKFURT.cid, blocking).sentence).toBe('Reconnecting (attempt 3, next try in 8s).');
    }
  });

  it('a connection that is healing now has no try to count to', () => {
    const now: VpnState = { Reconnecting: { attempt: 1, next_try_ms: 0, because: null } };
    expect(line(now)).toEqual({ pill: 'Reconnecting…', tone: 'warn', sentence: null, actions: ['turn-off'] });
    expect(blocked(now).sentence).toBe('Internet is paused.');
    // The tunnel still takes the traffic.
    expect(line(now, {}, FRANKFURT.cid, false).sentence).toBeNull();
  });

  it('an agent that went silent: what ended, what leaves outside the VPN, and never Blocked or Off', () => {
    const silent: VpnState = { Stopped: 'AgentSilent' };
    expect(line(silent)).toEqual({
      pill: 'Stopped', tone: 'bad', actions: ['try-again', 'turn-off'],
      sentence: 'The Citadel Agent did not respond for a while, so the VPN was turned off. Your traffic leaves without the VPN.',
    });
    expect(line(silent, { onlyNetworks: true }).sentence).toBe(
      'The Citadel Agent did not respond for a while, so the VPN was turned off. Traffic for the networks you chose leaves without the VPN.');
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

  it('access removed names the workspace and is only turned off, never retried; it is Blocked while the rules are in force', () => {
    expect(open({ Stopped: 'NotForYou' })).toEqual({ pill: 'Stopped', tone: 'bad', sentence: 'Tidewater Labs no longer gives your role VPN access.', actions: ['turn-off'] });
    expect(blocked({ Stopped: 'NotForYou' })).toEqual({
      pill: 'Blocked', tone: 'bad', sentence: 'Tidewater Labs no longer gives your role VPN access. Internet is blocked until you turn the VPN off.', actions: ['turn-off'],
    });
  });

  it('every other ending with the rules in force is Blocked too, whatever it was', () => {
    for (const why of ['NoLongerOffered', 'ExitStopped', 'HelperRefused', 'GrantUnusable', 'WouldLoop', 'PathTooNarrow', 'ServerChanged', 'RelayRuleClosed'] as const) {
      expect(blocked({ Stopped: why })).toMatchObject({ pill: 'Blocked', actions: ['turn-off'] });
      expect(open({ Stopped: why }).pill).toBe('Stopped');
    }
  });

  it('a VPN that is over while nobody knows of a block says so, with the way out, and never that traffic goes out', () => {
    const maybe: string = 'Internet may still be blocked. Turn the VPN off to end that.';
    for (const unknown of [null, undefined]) {
      const say = (state: VpnState): StateLine => line(state, {}, FRANKFURT.cid, unknown);
      expect(say({ Stopped: 'ExitStopped' })).toEqual({
        pill: 'Stopped', tone: 'bad', sentence: `Frankfurt stopped providing VPN. ${maybe}`, actions: ['turn-off', 'choose-another'],
      });
      expect(say({ Stopped: 'CouldNotStart' })).toMatchObject({
        sentence: `Frankfurt did not answer, so the VPN did not start. ${maybe}`, actions: ['turn-off', 'try-again'],
      });
      expect(say({ Stopped: 'NotForYou' })).toMatchObject({ sentence: expect.stringContaining(maybe), actions: ['turn-off'] });
      expect(say('Limited')).toMatchObject({ pill: 'Limited', sentence: `You have reached Frankfurt's limit. ${maybe}`, actions: ['turn-off', 'choose-another'] });
      expect(say({ Stopped: 'NothingInForce' })).toMatchObject({ sentence: expect.stringContaining(maybe), actions: ['turn-off', 'try-again'] });
    }
  });

  it('with only some networks through the VPN, only they are said to be blocked', () => {
    const only: Partial<StateContext> = { onlyNetworks: true };
    const chosen: string = 'Traffic for the networks you chose';
    expect(line('Blocked', only).sentence).toBe(`${chosen} is blocked until the VPN reconnects.`);
    expect(line('Limited', only, FRANKFURT.cid, true).sentence).toContain(`${chosen} is blocked until you turn the VPN off.`);
    expect(line('Limited', only, FRANKFURT.cid, null).sentence).toContain(`${chosen} may still be blocked.`);
    for (const next_try_ms of [0, 8_000]) {
      expect(line({ Reconnecting: { attempt: 2, next_try_ms } }, only, FRANKFURT.cid, true).sentence).toContain(`${chosen} is paused.`);
    }
  });

  it('a limit reached while the kill switch blocks is Blocked, with the way out', () => {
    expect(blocked('Limited')).toEqual({
      pill: 'Blocked', tone: 'bad', sentence: "You have reached Frankfurt's limit. Internet is blocked until you turn the VPN off.", actions: ['turn-off'],
    });
    expect(blocked({ Stopped: 'CouldNotStart' }).sentence).not.toContain('goes out');
  });

  it('a server that never answered says that the VPN did not start, and offers another try', () => {
    expect(open({ Stopped: 'CouldNotStart' })).toEqual({ pill: 'Stopped', tone: 'bad', sentence: 'Frankfurt did not answer, so the VPN did not start. Your traffic goes out without it.', actions: ['try-again'] });
  });

  it('a turn-off is not Off until the helper has put everything back, and may be asked for again', () => {
    expect(line({ TurningOff: { because: null } })).toEqual({ pill: 'Turning off…', tone: 'warn', sentence: 'Putting your network settings back.', actions: ['turn-off'] });
    expect(line({ TurningOff: { because: 'HelperNotAnswering' } }).sentence).toBe('VPN support is not answering, so the VPN is not off yet. Citadel keeps trying.');
  });

  it('a workspace that keeps VPN off relays says so at once, and offers another server', () => {
    expect(open({ Stopped: 'RelayRuleClosed' })).toEqual({
      pill: 'Stopped', tone: 'bad', sentence: 'Only a relay reaches Frankfurt, and Tidewater Labs does not send VPN through relays.', actions: ['choose-another'],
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
    expect(open({ Stopped: 'NoLongerOffered' })).toEqual({ pill: 'Stopped', tone: 'bad', sentence: 'Frankfurt is not available right now.', actions: ['choose-another'] });
    expect(open({ Stopped: 'WorkspaceAway' })).toMatchObject({ sentence: expect.stringContaining('Tidewater Labs can\'t be reached, so the VPN is off until it is back.'), actions: ['try-again'] });
    expect(open({ Stopped: 'CouldNotStart' })).toMatchObject({ sentence: expect.stringContaining('Frankfurt did not answer'), actions: ['try-again'] });
    expect(open({ Stopped: 'NoDatagramPath' })).toMatchObject({ sentence: 'This network blocks the kind of connection the VPN needs. Your traffic goes out without it.', actions: ['try-again'] });
  });

  it('Limited, waiting for permission, a sign-in network and an overlap each say their sentence', () => {
    expect(open('Limited')).toMatchObject({ pill: 'Limited', sentence: "You have reached Frankfurt's limit.", actions: ['choose-another'] });
    expect(line('WaitingForPermission')).toMatchObject({ pill: 'Waiting', sentence: 'Approve Citadel in System Settings to continue.', actions: ['open-system-settings'] });
    expect(line('NetworkNeedsSignIn')).toMatchObject({ pill: 'Waiting', sentence: 'This network needs you to sign in first.', actions: ['pause'] });
    expect(line('AddressOverlap')).toMatchObject({ pill: 'Waiting', sentence: "Frankfurt's addresses overlap with your local network. Some local devices may be unreachable.", actions: ['continue', 'cancel'] });
  });

  it('a server not in the offered list, or none, is "a server", never a guessed name', () => {
    expect(line('Connected', {}, 999n).sentence).toBe('Through a server. 23 ms.');
    expect(line('Connecting', {}, null).sentence).toBe('Connecting to a server.');
  });

  it('never says "anonymous", "exit node" or "hop"', () => {
    const states: VpnState[] = ['Off', 'WaitingForPermission', 'Connecting', 'Connected', 'Blocked', 'Limited', 'NetworkNeedsSignIn', 'AddressOverlap',
      { Reconnecting: { attempt: 1, next_try_ms: 1000 } }, { ChangingServer: { next: LISBON.cid } }, { Paused: { until_ms: 0n } },
      { Stopped: 'NoLongerOffered' }, { Stopped: 'NoDatagramPath' }, { Stopped: 'PathTooNarrow' }, { Stopped: 'NotForYou' }, { Stopped: 'RelayRuleClosed' }, { Stopped: 'WorkspaceAway' }, { Stopped: 'CouldNotStart' },
      { Reconnecting: { attempt: 1, next_try_ms: 1000, because: 'RelayMayNotCarry' } },
      { Reconnecting: { attempt: 1, next_try_ms: 1000, because: 'VolunteerNotRelaying' } }];
    for (const s of states) expect(JSON.stringify(line(s))).not.toMatch(/anonymous|exit node|\bhop\b/i);
  });
});

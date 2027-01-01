/** What each server's row says of connection records, and what is asked before one may keep them (20 §20.1). */
import { describe, expect, it } from 'vitest';
import type { VpnOfferedServer, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { agreeAction, consentDue, type RecordsSubject } from '../consent';
import { dueAfter, recordsLine } from '../records';
import { describeState, type StateLine } from '../state';
import { connectedView, FRANKFURT, LISBON, MIRA, offView, UNCHOSEN } from './vpn-view-fixtures';

const WS: string = 'Tidewater Labs';
const due = (s: VpnOfferedServer, days: number = 30): VpnOfferedServer => ({ ...s, online: true, records: { Connections: { days } }, states: { on: true, days }, records_due: days });
const on = (server: VpnSettings['server']): VpnSettings => ({ ...UNCHOSEN, enabled: true, server });
const COUNTS: string = 'Keeps only how much data you use each day';

describe('what a server would keep of this account', () => {
  it("says the server's word, and the account's own choice only where that decides", () => {
    expect(recordsLine(FRANKFURT, 'ServerSetting')).toBe(COUNTS);
    expect(recordsLine(FRANKFURT, 'Off')).toBe(COUNTS);
    expect(recordsLine(LISBON, 'ServerSetting')).toBe('Keeps a record of where you connect, for 7 days');
    expect(recordsLine(LISBON, 'On')).toBe('Keeps a record of where you connect, for 7 days');
    expect(recordsLine({ ...LISBON, records: 'Counts' }, 'Off')).toBe(`${COUNTS}. Records are off for you.`);
    expect(recordsLine({ ...FRANKFURT, records: { Connections: { days: 1 } } }, 'On')).toBe('Keeps a record of where you connect, for 1 day. Records are on for you.');
  });
});

describe('a server that would keep records is asked about before it is used', () => {
  const asked: RecordsSubject = { kind: 'records', cid: FRANKFURT.cid, name: 'Frankfurt', days: 30 };

  it('the one chosen, by name and days; agreeing names both', () => {
    const view: VpnView = offView({ offered: [due(FRANKFURT), LISBON] });
    expect(consentDue(view, on({ WorkspaceServer: { cid: FRANKFURT.cid } }), WS)).toEqual(asked);
    expect(consentDue(view, on({ WorkspaceServer: { cid: LISBON.cid } }), WS)).toBeNull();
    expect(agreeAction({ kind: 'records', cid: FRANKFURT.cid, name: 'Frankfurt', days: 30 })).toEqual({ AgreeRecords: { cid: FRANKFURT.cid, days: 30 } });
  });

  it("the workspace's servers as such are asked about first", () => {
    expect(consentDue(offView({ workspace_agreed: false, offered: [due(FRANKFURT)] }), on('Automatic'), WS)).toEqual({ kind: 'workspace', workspace: WS });
  });

  it('Automatic passes such a server over, and asks only where it has no other', () => {
    expect(consentDue(offView({ offered: [due(FRANKFURT), { ...LISBON, online: true }] }), on('Automatic'), WS)).toBeNull();
    expect(consentDue(offView({ offered: [due(FRANKFURT), LISBON] }), on('Automatic'), WS)).toEqual(asked);
    expect(consentDue(offView({ offered: [due(FRANKFURT), { ...LISBON, online: true, new_since_agreed: true }] }), on('Automatic'), WS)).toEqual(asked);
  });

  it('a person agreed to whose computer now keeps records is asked about again, and not before they are agreed to', () => {
    const mira = (agreed: boolean): VpnView => offView({ offered: [{ ...due(MIRA), agreed }] });
    expect(consentDue(mira(true), on({ Person: { cid: MIRA.cid } }), WS)).toEqual({ ...asked, cid: MIRA.cid, name: 'Mira Okafor' });
    expect(consentDue(mira(false), on({ Person: { cid: MIRA.cid } }), WS)).toMatchObject({ kind: 'person', records: { Connections: { days: 30 } } });
  });
});

describe('a choice under which the server in use would keep records is asked about first', () => {
  it('only for the server in use, and only where that was not agreed to', () => {
    expect(dueAfter(connectedView(), 'On')).toEqual({ server: FRANKFURT, days: 30 });
    expect(dueAfter(connectedView(), 'ServerSetting')).toBeNull();
    expect(dueAfter(connectedView(), 'Off')).toBeNull();
    expect(dueAfter(offView(), 'On')).toBeNull();
    expect(dueAfter(connectedView({ server: LISBON.cid }), 'On')).toBeNull();
    const off: VpnView = { ...connectedView({ server: LISBON.cid }), offered: [{ ...LISBON, records: 'Counts' }] };
    expect(dueAfter(off, 'ServerSetting')).toMatchObject({ days: 7 });
  });
});

describe('a VPN that ended over records goes on by the person, never by itself', () => {
  const stopped = (why: 'KeepsMoreRecords' | 'CannotRecord', offered: readonly VpnOfferedServer[], blocking: boolean): StateLine =>
    describeState(connectedView({ state: { Stopped: why }, blocking }).status, offered, { workspace: WS, noServerVpn: null, nowMs: 0, receivedAtMs: 0, rttMs: null, onlyNetworks: false });

  it('a server that keeps them now, or for longer, says for how long and can be kept', () => {
    const line: StateLine = stopped('KeepsMoreRecords', [due(FRANKFURT, 90)], true);
    expect(line.pill).toBe('Blocked');
    expect(line.sentence).toBe('Frankfurt now keeps a record of where you connect, for 90 days. Internet is blocked until you turn the VPN off.');
    expect(line.actions).toEqual(['keep-using', 'records-off', 'choose-another', 'turn-off']);
  });

  it('one that cannot write them offers no keeping on with them', () => {
    expect(stopped('CannotRecord', [due(FRANKFURT)], false)).toEqual({
      pill: 'Stopped', tone: 'bad', sentence: "Frankfurt couldn't write its connection records, so it ended your connection.", actions: ['records-off', 'choose-another', 'turn-off'],
    });
  });
});

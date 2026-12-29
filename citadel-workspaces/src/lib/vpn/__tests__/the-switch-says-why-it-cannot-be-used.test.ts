import { describe, expect, it } from 'vitest';
import { whyBlocked, type AvailabilityInput } from '../availability';
import { greetingVpn } from '../greeting';

const input = (over: Partial<AvailabilityInput> = {}): AvailabilityInput => ({ support: 'Ready', offeredCount: 2, serverVpn: 'known', hosted: false, workspace: 'Tidewater Labs', managesNetwork: false, refusal: null, ...over });

describe('the switch says why it cannot be used, with at most one action (10 §10.3)', () => {
  it('is usable when the agent is ready and a server is offered', () => {
    expect(whyBlocked(input())).toBeNull();
  });

  it('an in-page agent needs the app, with a way to get it', () => {
    expect(whyBlocked(input({ support: 'NoDevice' }))).toEqual({ sentence: 'VPN needs the Citadel app on a computer.', more: null, action: 'get-app' });
  });

  it('a helper not yet allowed offers Allow…, one out of step offers Update (both the agent preparing it)', () => {
    expect(whyBlocked(input({ support: 'NeedsHelper' }))).toEqual({ sentence: 'Citadel needs your permission to manage VPN connections.', more: null, action: 'allow' });
    expect(whyBlocked(input({ support: { HelperOutdated: { helper: 1, agent: 2 } } }))).toEqual({ sentence: 'VPN support needs updating.', more: null, action: 'update' });
  });

  it('nothing offered: a member is told, an admin is also shown where to add one', () => {
    expect(whyBlocked(input({ offeredCount: 0 }))).toEqual({ sentence: 'Tidewater Labs does not offer a VPN server.', more: null, action: null });
    expect(whyBlocked(input({ offeredCount: 0, managesNetwork: true }))).toEqual({ sentence: 'Tidewater Labs does not offer a VPN server.', more: 'Add one in Network settings.', action: 'open-network' });
  });

  it('owed terms and VPN on through another account are said', () => {
    expect(whyBlocked(input({ refusal: 'TermsNotAccepted' }))?.sentence).toBe('Accept the updated terms to use VPN.');
    expect(whyBlocked(input({ refusal: { OnElsewhere: { cid: 5n } } }))?.sentence).toBe('VPN is on through another account.');
  });
});

describe("the greeting's vpn field is the runtime gate (09 §9.3)", () => {
  it('absent, undefined (WASM None) or null is an agent built without VPN', () => {
    expect(greetingVpn({})).toBeNull();
    expect(greetingVpn({ vpn: 'NeedsPackage' })).toBe('NeedsPackage');
    expect(greetingVpn({ vpn: undefined })).toBeNull();
    expect(greetingVpn({ vpn: null })).toBeNull();
  });

  it('each value the type names is read as itself', () => {
    for (const v of ['NoDevice', 'NeedsHelper', 'Ready'] as const) expect(greetingVpn({ vpn: v })).toBe(v);
    expect(greetingVpn({ vpn: { HelperOutdated: { helper: 1, agent: 2 } } })).toEqual({ HelperOutdated: { helper: 1, agent: 2 } });
  });

  it('a value this page does not know hides the section rather than guess', () => {
    expect(greetingVpn({ vpn: 'SomethingNewer' })).toBeNull();
  });
});

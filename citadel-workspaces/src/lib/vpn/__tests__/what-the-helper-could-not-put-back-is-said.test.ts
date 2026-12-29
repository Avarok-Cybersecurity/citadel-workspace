/**
 * When VPN support could not undo an earlier tunnel (VpnStuck), the switch says what is stuck, in
 * one sentence per plan 10 §10.3, with Try again; only stuck firewall rules say the internet is
 * still blocked. The same sentence answers a refused change. The kill switch's hold is said from
 * the agent's figure (VpnView.kill_switch_hold_secs), never a copy of it.
 */
import { describe, expect, it } from 'vitest';
import type { VpnStuck } from 'citadel-internal-service-wasm-client';
import { whyBlocked, type AvailabilityInput, type Blocked } from '../availability';
import { failureSentence } from '../copy';
import { greetingVpn } from '../greeting';
import { holdWords } from '../duration';

const input = (over: Partial<AvailabilityInput> = {}): AvailabilityInput => ({ support: 'Ready', offeredCount: 2, serverVpn: 'known', hosted: false, workspace: 'Tidewater Labs', managesNetwork: false, refusal: null, ...over });
const STUCK: readonly VpnStuck[] = ['Device', 'Route', 'Dns', 'Rules', 'Journal', 'Tool'];

describe('what the helper could not put back', () => {
  it('names each thing, keeps trying, and offers Try again', () => {
    expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at: 'Dns' } } }))).toEqual({ sentence: 'VPN support could not put back your DNS settings. It keeps trying.', more: 'If it stays, restart your computer.', action: 'retry-helper' });
    expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at: 'Route' } } }))?.sentence).toBe('VPN support could not remove a route. It keeps trying.');
    expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at: 'Device' } } }))?.sentence).toBe('VPN support could not close its network device. It keeps trying.');
    expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at: 'Journal' } } }))?.sentence).toBe('VPN support could not clear its own record. It keeps trying.');
    expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at: 'Tool' } } }))).toEqual({ sentence: 'VPN support could not run a system tool it needs.', more: 'If it stays, restart your computer.', action: 'retry-helper' });
  });

  it('only stuck firewall rules say the internet is still blocked', () => {
    expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at: 'Rules' } } }))?.sentence)
      .toBe('VPN support could not remove its firewall rules, so the internet is still blocked.');
    for (const at of STUCK.filter((s: VpnStuck): boolean => s !== 'Rules')) {
      expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at } } }))?.sentence).not.toMatch(/block/i);
      expect(failureSentence({ HelperRecoveryFailed: { at } }, 'Tidewater Labs')).not.toMatch(/block/i);
    }
  });

  it('every stuck message ends with the way out: restart if it stays', () => {
    for (const at of STUCK) {
      expect(whyBlocked(input({ support: { HelperRecoveryFailed: { at } } }))?.more).toBe('If it stays, restart your computer.');
      expect(whyBlocked(input({ refusal: { HelperRecoveryFailed: { at } } }))?.more).toBe('If it stays, restart your computer.');
      expect(failureSentence({ HelperRecoveryFailed: { at } }, 'Tidewater Labs')).toMatch(/ If it stays, restart your computer\.$/);
    }
    expect(whyBlocked(input({ support: { HelperOutdated: { helper: 1, agent: 2 } } }))?.more).toBeNull();
  });

  it('a refused change says the same sentence, and an outdated helper is still Update', () => {
    expect(failureSentence({ HelperRecoveryFailed: { at: 'Rules' } }, 'Tidewater Labs')).toContain('the internet is still blocked');
    expect(failureSentence({ OnElsewhere: { cid: 5n } }, 'Tidewater Labs')).toBe('VPN is on through another account.');
    expect(whyBlocked(input({ refusal: { HelperRecoveryFailed: { at: 'Route' } } }))?.sentence).toBe('VPN support could not remove a route. It keeps trying.');
    expect(whyBlocked(input({ support: { HelperOutdated: { helper: 1, agent: 2 } } }))?.action).toBe('update');
  });

  it('a helper in use by another account says so, from the greeting or a refusal, with nothing to press', () => {
    const inUse: Blocked = { sentence: 'VPN support is in use by another account on this computer.', more: null, action: null };
    expect(whyBlocked(input({ support: 'HelperInUse' }))).toEqual(inUse);
    expect(whyBlocked(input({ refusal: 'HelperInUse' }))).toEqual(inUse);
    expect(failureSentence('HelperInUse', 'Tidewater Labs')).toBe(inUse.sentence);
    expect(greetingVpn({ vpn: 'HelperInUse' })).toBe('HelperInUse');
  });

  it('the greeting carries it, and refuses a stuck part it does not know', () => {
    expect(greetingVpn({ vpn: { HelperRecoveryFailed: { at: 'Rules' } } })).toEqual({ HelperRecoveryFailed: { at: 'Rules' } });
    expect(greetingVpn({ vpn: { HelperRecoveryFailed: { at: 'Firmware' } } })).toBeNull();
  });
});

describe("the kill switch's hold, in words", () => {
  it('says the figure the agent sent', () => {
    expect(holdWords(600)).toBe('10 minutes');
    expect(holdWords(60)).toBe('1 minute');
    expect(holdWords(90)).toBe('1 minute 30 seconds');
    expect(holdWords(45)).toBe('45 seconds');
    expect(holdWords(3_600)).toBe('1 hour');
    expect(holdWords(5_400)).toBe('1 hour 30 minutes');
  });
});

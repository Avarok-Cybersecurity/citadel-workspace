import { describe, expect, it } from 'vitest';
import { checkRelayLimits, relayLimitsDraft, relayLimitsKey } from '../relay-limits';

describe("a volunteer's VPN limits are each Unlimited or a value (10 §10.8)", () => {
  it('reads the held pair as a draft in Mbit/s, Unlimited by default', () => {
    expect(relayLimitsDraft({ bandwidth_kbps: { total: 'Unlimited', per_peer: 'Unlimited' } })).toEqual({ total: { unlimited: true, mbps: '' }, perPeer: { unlimited: true, mbps: '' } });
    expect(relayLimitsDraft({ bandwidth_kbps: { total: { AtMost: 20_000 }, per_peer: { AtMost: 2_500 } } }).perPeer).toEqual({ unlimited: false, mbps: '2.5' });
  });

  it('sends kbit/s, and Unlimited as the explicit choice', () => {
    expect(checkRelayLimits({ total: { unlimited: false, mbps: '20' }, perPeer: { unlimited: true, mbps: '' } })).toEqual({ ok: false, field: 'perPeer', message: 'For any one person cannot be more than in all.' });
    expect(checkRelayLimits({ total: { unlimited: true, mbps: '' }, perPeer: { unlimited: false, mbps: '2.5' } })).toEqual({ ok: true, limits: { bandwidth_kbps: { total: 'Unlimited', per_peer: { AtMost: 2_500 } } } });
  });

  it('a value is never blank, zero or not a number', () => {
    for (const mbps of ['', '0', 'abc', '-3']) expect(checkRelayLimits({ total: { unlimited: false, mbps }, perPeer: { unlimited: true, mbps: '' } })).toMatchObject({ ok: false, field: 'total' });
  });

  it('for any one person may not exceed in all', () => {
    expect(checkRelayLimits({ total: { unlimited: false, mbps: '5' }, perPeer: { unlimited: false, mbps: '6' } })).toMatchObject({ ok: false, field: 'perPeer' });
    expect(checkRelayLimits({ total: { unlimited: false, mbps: '5' }, perPeer: { unlimited: false, mbps: '5' } }).ok).toBe(true);
  });

  it('a key that moves exactly when the held pair does', () => {
    expect(relayLimitsKey({ bandwidth_kbps: { total: 'Unlimited', per_peer: { AtMost: 9 } } })).toBe('u/9');
  });
});

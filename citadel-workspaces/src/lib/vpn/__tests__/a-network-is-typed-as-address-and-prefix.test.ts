import { describe, expect, it } from 'vitest';
import { networkText, parseNetwork } from '../networks';

describe('a network is typed as address/prefix, IPv4 or IPv6 (dual-stack, 18 §18.5)', () => {
  it('reads both families', () => {
    expect(parseNetwork(' 10.0.0.0/8 ')).toEqual({ addr: '10.0.0.0', prefix: 8 });
    expect(parseNetwork('FD00::/8')).toEqual({ addr: 'fd00::', prefix: 8 });
    expect(parseNetwork('2001:db8:0:0:0:0:0:1/128')).toEqual({ addr: '2001:db8:0:0:0:0:0:1', prefix: 128 });
  });

  it('refuses what is not one', () => {
    for (const bad of ['10.0.0.0', '10.0.0.0/33', '256.0.0.0/8', 'fd00::/129', '1:2:3:4:5:6:7:8:9/64', 'a::b::c/64', 'printer/24', '']) expect(parseNetwork(bad), bad).toBeNull();
  });

  it('writes one back as it was read', () => {
    expect(networkText({ addr: '192.168.1.0', prefix: 24 })).toBe('192.168.1.0/24');
  });
});

/**
 * Specs used to warn and carry on when the P2P link never came up, so they failed later on
 * a symptom. The verdict must name every side that is down, and pass only when none is.
 */
import { describe, it, expect } from 'vitest';
import { p2pNeverConnected } from '../p2p-connectivity-verdict.js';

describe('p2pNeverConnected', () => {
  it('passes when every side is connected', () => {
    expect(p2pNeverConnected([
      { user: 'alice', peer: 'bob', ready: true },
      { user: 'bob', peer: 'alice', ready: true },
    ])).toBeNull();
  });

  it('fails when one side never connected, naming that side only', () => {
    const failure: string | null = p2pNeverConnected([
      { user: 'alice', peer: 'bob', ready: true },
      { user: 'bob', peer: 'alice', ready: false },
    ]);
    expect(failure).toBe('P2P never connected: bob -> alice');
  });

  it('names both sides when neither connected', () => {
    expect(p2pNeverConnected([
      { user: 'alice', peer: 'bob', ready: false },
      { user: 'bob', peer: 'alice', ready: false },
    ])).toBe('P2P never connected: alice -> bob, bob -> alice');
  });

  it('refuses to judge no sides at all rather than pass vacuously', () => {
    expect(() => p2pNeverConnected([])).toThrow(/no side/);
  });
});

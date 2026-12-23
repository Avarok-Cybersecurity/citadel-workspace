/**
 * The copied call diagnostics end with the tab's identity lines, naming peers as the text above
 * names them.
 *
 * Real: the ledger, the lines, the agent-mode store. The reading is a literal: only its peer
 * order is read here. Control: returning `text` alone from withCallIdentity fails the first case.
 */
import { describe, it, expect } from 'vitest';
import { withCallIdentity } from '../identity-diagnostics';
import { callIdentity } from '@/lib/call/identity/call-identity';
import type { CallHealthReading } from '@/lib/call/call-health';

function readingWith(peers: bigint[]): CallHealthReading {
  return { snapshot: { peers: peers.map((peer: bigint): { peer: bigint } => ({ peer })) } } as unknown as CallHealthReading;
}

describe('the copied diagnostics', () => {
  it('end with what the call is attached to, per peer in the reading\'s order', () => {
    callIdentity.bound(22n, { peerConnection: '00000000000000000000000012345678', generation: 4n });
    const text: string = withCallIdentity('the readout', readingWith([11n, 22n]));
    const lines: string[] = text.split('\n');
    expect(lines[0]).toBe('the readout');
    expect(lines[1]).toMatch(/^Window …\w{4}; agent: /);
    expect(lines[2]).toBe('peer 1 media session: none this tab opened');
    expect(lines[3]).toBe('peer 2 media session: connection …12345678, generation 4');
    expect(lines[4]).toMatch(/^Not for this call: /);
    callIdentity.callEnded();
  });

  it('are left as they are when there is no reading to name peers by', () => {
    expect(withCallIdentity('No call health reading yet.', null)).toBe('No call health reading yet.');
  });
});

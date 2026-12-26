/**
 * The call diagnostics name the window, the agent, the connection and the media session (P7),
 * and how often something arrived that was not this call's.
 *
 * Two people's pasted reports must show whether their ends were on one connection: the same
 * tail on both, or not. And nothing in these lines may identify anyone: a tail of a random id
 * and a count.
 */
import { describe, it, expect } from 'vitest';
import { CallIdentity } from '../call-identity';
import { agentWords, identityLines } from '../identity-text';

const CONNECTION: string = '0123456789abcdef0123456789abcdef';

describe('the identity lines', () => {
  it('show the same connection tail at both ends of one connection', () => {
    const here: CallIdentity = new CallIdentity('11111111-aaaa');
    const there: CallIdentity = new CallIdentity('22222222-bbbb');
    here.bound(2n, { peerConnection: CONNECTION, generation: 3n });
    there.bound(1n, { peerConnection: CONNECTION, generation: 41n });
    const mine: string[] = identityLines(here, agentWords('loopback'), [{ peer: 2n, label: 'peer 1' }]);
    const theirs: string[] = identityLines(there, agentWords('worker'), [{ peer: 1n, label: 'peer 1' }]);
    expect(mine[0]).toBe('Window …aaaa; agent: installed on this device');
    expect(theirs[0]).toBe('Window …bbbb; agent: running in this page');
    expect(mine[1]).toBe('peer 1 media session: connection …89abcdef, generation 3');
    expect(theirs[1]).toBe('peer 1 media session: connection …89abcdef, generation 41');
  });

  it('say so when this tab opened no session with a peer', () => {
    const lines: string[] = identityLines(new CallIdentity('w'), agentWords('undecided'), [{ peer: 2n, label: 'peer 1' }]);
    expect(lines[1]).toBe('peer 1 media session: none this tab opened');
    expect(lines[2]).toBe('Not for this call: nothing');
  });

  it('count what was not for this call, by what it was', () => {
    const identity: CallIdentity = new CallIdentity('w');
    identity.count('foreign_open');
    identity.count('foreign_open');
    identity.count('binding_mismatch');
    expect(identityLines(identity, 'x', []).at(-1)).toBe(
      "Not for this call: another tab's media sessions: 2; heartbeats naming another connection: 1",
    );
  });

  it('never carry the whole of an id', () => {
    const identity: CallIdentity = new CallIdentity('11111111-2222-3333-4444-555555555555');
    identity.bound(2n, { peerConnection: CONNECTION, generation: 1n });
    const text: string = identityLines(identity, 'x', [{ peer: 2n, label: 'peer 1' }]).join('\n');
    expect(text).not.toContain(CONNECTION);
    expect(text).not.toContain(identity.window);
  });
});

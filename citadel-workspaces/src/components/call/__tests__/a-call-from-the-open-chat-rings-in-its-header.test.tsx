/**
 * If the caller's conversation is already open, the conversation's header rings (CallHeaderStrip)
 * and the app-wide card stands down, so the same call is not offered twice. Anywhere else the card
 * stays as it is, and a group call always keeps it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { CallContext } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import { aCall, callContext, callPerson } from '@/test-utils/call-fixtures';
import { RingingCall } from '../RingingCall';
import { registerViewedPeerChat } from '../call-stage-presence';

const ringingFrom = (home: CallState['home'] = { kind: 'direct' }): CallState =>
  aCall({ status: 'ringing-in', outgoing: false, caller: 2n, home }, [callPerson(2n, { status: 'invited' })]);

function ring(call: CallState): void {
  render(<CallContext.Provider value={callContext({ call })}><RingingCall /></CallContext.Provider>);
}

const releases: Array<() => void> = [];
afterEach((): void => { for (const release of releases.splice(0)) act(release); });

describe('a call ringing from someone whose chat is open', () => {
  it('rings on the card while their chat is not on screen', () => {
    ring(ringingFrom());
    expect(screen.getByTestId('incoming-call-card')).toBeInTheDocument();
  });

  it('leaves the ringing to the chat’s header while it is', () => {
    act((): void => { releases.push(registerViewedPeerChat(2n)); });
    ring(ringingFrom());
    expect(screen.queryByTestId('incoming-call-card')).toBeNull();
  });

  it('comes back as soon as the chat closes', () => {
    let release: () => void = (): void => undefined;
    act((): void => { release = registerViewedPeerChat(2n); });
    ring(ringingFrom());
    act(release);
    expect(screen.getByTestId('incoming-call-card')).toBeInTheDocument();
  });

  it('is not fooled by a different person’s chat being open', () => {
    act((): void => { releases.push(registerViewedPeerChat(9n)); });
    ring(ringingFrom());
    expect(screen.getByTestId('incoming-call-card')).toBeInTheDocument();
  });

  it('keeps the card for a group call, which the 1:1 header does not ring', () => {
    act((): void => { releases.push(registerViewedPeerChat(2n)); });
    ring(ringingFrom({ kind: 'group', roomId: 'r1' }));
    expect(screen.getByTestId('incoming-call-card')).toBeInTheDocument();
  });
});

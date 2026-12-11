/**
 * In a group call, somebody whose Citadel is too old to meet this one used to vanish from the
 * stage without a word. The call goes on; the stage says who could not join and what they need.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { initialState, NO_MEDIA, type CallState } from '@/lib/call/call-state';
import { reduce } from '@/lib/call/call-reducer';
import { CouldNotJoin } from '../CouldNotJoin';

const ADA: bigint = 7n;
const BOB: bigint = 8n;

function groupCall(): CallState {
  const invited: CallState | null = reduce(null, {
    type: 'invite-sent', callId: 'c', home: { kind: 'group', roomId: 'r' }, media: NO_MEDIA,
    invitees: [{ cid: ADA, username: 'ada' }, { cid: BOB, username: 'bob' }],
  });
  return [ADA, BOB].reduce(
    (state: CallState, cid: bigint): CallState => reduce(state, { type: 'peer-accepted', cid, media: NO_MEDIA }) ?? state,
    invited ?? initialState('c'),
  );
}

describe('somebody who could not join a group call', () => {
  it('is named on the stage with what they need, and the call goes on', () => {
    const call: CallState | null = reduce(groupCall(), { type: 'peer-left', cid: ADA, refusal: 'PeerAgentOutdated' });
    expect(call?.status).not.toBe('ended');

    render(<CouldNotJoin participants={[...(call?.participants.values() ?? [])]} />);

    expect(screen.getByRole('status').textContent).toBe("ada's Citadel Agent needs an update before you can call each other.");
  });

  it('says nothing of somebody who hung up', () => {
    const call: CallState | null = reduce(groupCall(), { type: 'peer-left', cid: ADA });

    const { container } = render(<CouldNotJoin participants={[...(call?.participants.values() ?? [])]} />);

    expect(container.textContent).toBe('');
  });

  it('fails the call with the reason when nobody is left to talk to', () => {
    const one: CallState | null = reduce(groupCall(), { type: 'peer-left', cid: BOB });
    const none: CallState | null = reduce(one, { type: 'peer-left', cid: ADA, refusal: 'PeerPageOutdated' });

    expect(none).toMatchObject({ status: 'failed', reason: 'PeerPageOutdated' });
  });
});

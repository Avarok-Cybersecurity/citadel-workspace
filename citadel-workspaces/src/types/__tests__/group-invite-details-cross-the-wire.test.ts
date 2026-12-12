/** An invitation's details as CBOR carries them between two apps, and what is refused on arrival. */
import { describe, expect, it } from 'vitest';
import { P2PCommandType, deserializeP2PCommand, serializeP2PCommand } from '../p2p-commands';
import { MAX_INVITE_MEMBERS, readGroupInviteDetails, type GroupInviteDetails } from '../group-invite-details';

const DETAILS: GroupInviteDetails = { group_id: '9:1', name: 'Design', members: [{ cid: 12345678901234567890n, username: 'alice' }, { cid: 9n, username: 'bob' }] };

describe('group invite details', () => {
  it('come back as they were sent', () => {
    const received: unknown = deserializeP2PCommand(serializeP2PCommand({ type: P2PCommandType.GroupInviteDetails, payload: DETAILS })).payload;
    expect(readGroupInviteDetails(received)).toEqual(DETAILS);
  });

  it('are refused when they are not details', () => {
    const many: GroupInviteDetails['members'] = Array.from({ length: MAX_INVITE_MEMBERS + 1 }, () => DETAILS.members[0]);
    for (const bad of [null, {}, { ...DETAILS, name: 'x'.repeat(201) }, { ...DETAILS, members: many }, { ...DETAILS, members: [{ cid: '9', username: 'a' }] }, { ...DETAILS, members: [{ cid: 9n }] }]) {
      expect(readGroupInviteDetails(bad)).toBeNull();
    }
  });
});

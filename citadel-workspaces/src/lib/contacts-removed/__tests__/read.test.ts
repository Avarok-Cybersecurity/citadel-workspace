import { describe, expect, it } from 'vitest';
import { isRegistrationMissing, readContactsRemoved, removalSentence, type ContactsRemoved, type RemovedContactNotice } from '../read';

function wire(removed: unknown[]): Record<string, unknown> {
  return { ContactsRemovedNotification: { cid: 7n, removed, request_id: undefined } };
}

describe('readContactsRemoved', () => {
  it('reads each removed contact with who removed it', () => {
    const read: ContactsRemoved | null = readContactsRemoved({
      Response: wire([{ peer_cid: 2n, peer_username: 'sam', ended_by: 'Peer', at_ms: 9n }]),
    });
    expect(read).toEqual({ cid: 7n, removed: [{ peerCid: 2n, peerUsername: 'sam', reason: 'Peer' }] });
  });

  it('reads a removal the server kept no record of as unknown', () => {
    const read: ContactsRemoved | null = readContactsRemoved(wire([{ peer_cid: 2n, peer_username: undefined, ended_by: undefined, at_ms: undefined }]));
    expect(read?.removed[0]).toEqual({ peerCid: 2n, peerUsername: null, reason: 'Unknown' });
  });

  it('reads nothing from another message, a malformed one, or one that removes nobody', () => {
    expect(readContactsRemoved({ SupervisorNotification: { cid: 7n } })).toBeNull();
    expect(readContactsRemoved({ ContactsRemovedNotification: { cid: '7', removed: [] } })).toBeNull();
    expect(readContactsRemoved(wire([{ peer_cid: 'x' }]))).toBeNull();
  });
});

describe('removalSentence', () => {
  const contact = (reason: RemovedContactNotice['reason']): RemovedContactNotice => ({ peerCid: 2n, peerUsername: 'sam', reason });

  it('says who removed the contact', () => {
    expect(removalSentence(contact('Peer'))).toBe('sam removed you as a contact.');
    expect(removalSentence(contact('ThisAccount'))).toContain('on one of your devices');
    expect(removalSentence(contact('Unknown'))).toBe('sam is no longer one of your contacts.');
  });
});

describe('isRegistrationMissing', () => {
  it("matches the agent's dial failure and nothing else", () => {
    expect(isRegistrationMissing('Registration missing with peer 42')).toBe(true);
    expect(isRegistrationMissing('find_target FAILED: Target pair not found')).toBe(false);
  });
});

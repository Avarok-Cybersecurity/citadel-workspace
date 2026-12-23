/**
 * A path a workspace member volunteers says so, naming them from the roster: "Via Sam
 * (volunteer)", with the green heart and why it is safe. Nothing else changes: what the
 * supervising agent says comes first, and an upgrade under way keeps its own words.
 */
import { describe, expect, it } from 'vitest';
import { parsePeerPathReport } from '../path';
import { headerPathLabel, VOLUNTEER_PATH_COPY, withVolunteer, type ChatLinkState, type ChatPathLabel } from '../chat-path-copy';
import type { PeerPathReport } from '@/types/ice-servers';

const names = (cid: bigint): string => (cid === 11n ? 'Sam' : 'someone');
const link: ChatLinkState = { paused: false, connected: true };

describe('a volunteered path', () => {
  it('carries its volunteer only on a peer_relay path', () => {
    expect(parsePeerPathReport({ path: 'peer_relay', upgrading: false, via: 11n })?.via).toBe(11n);
    expect(parsePeerPathReport({ path: 'turn', upgrading: false, via: 11n })?.via).toBeUndefined();
    expect(parsePeerPathReport({ path: 'peer_relay', upgrading: false, via: '11' })?.via, 'not a CID').toBeUndefined();
  });

  it('names the volunteer and explains, with the heart', () => {
    const route: PeerPathReport = { path: 'peer_relay', upgrading: false, via: 11n };
    const label: ChatPathLabel = withVolunteer(headerPathLabel(link, route, null), route, names);
    expect(label).toEqual({ text: 'Via Sam (volunteer)', tooltip: VOLUNTEER_PATH_COPY.why('Sam'), kind: 'relayed', volunteer: true });
  });

  it('says "a volunteer" when the agent did not name one', () => {
    const route: PeerPathReport = { path: 'peer_relay', upgrading: false };
    expect(withVolunteer(headerPathLabel(link, route, null), route, names).text).toBe(VOLUNTEER_PATH_COPY.anyone);
  });

  it('leaves every other label as it was', () => {
    const relay: PeerPathReport = { path: 'server_relay', upgrading: false };
    const before: ChatPathLabel = headerPathLabel(link, relay, null);
    expect(withVolunteer(before, relay, names)).toBe(before);
    const route: PeerPathReport = { path: 'peer_relay', upgrading: false, via: 11n };
    const healing: ChatPathLabel = headerPathLabel(link, route, 'healing');
    expect(withVolunteer(healing, route, names)).toBe(healing);
    const upgrading: PeerPathReport = { ...route, upgrading: true };
    const moving: ChatPathLabel = headerPathLabel(link, upgrading, null);
    expect(withVolunteer(moving, upgrading, names)).toBe(moving);
  });
});

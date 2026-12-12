/**
 * The first screen lists every account this device knows. One the agent holds a session for is
 * "Signed in" and opens in one tap; a saved one it holds none for is "Signed out" and its tap is
 * its sign-in. Until the agent has answered, a saved account is neither: nothing is claimed about
 * it. An account is listed once, however the two lists spell its server. Pure: no mocks.
 */
import { describe, it, expect } from 'vitest';
import { savedButNotLive, type SavedAccountCard } from '../saved-accounts';

const saved = (username: string, serverAddress: string, fullName: string = '', workspaceName?: string): { username: string; serverAddress: string; fullName: string; workspaceName?: string } => ({ username, serverAddress, fullName, workspaceName });
const live = (username: string, server_address: string): { username: string; server_address: string; server_host: string | null } => ({ username, server_address, server_host: null });

describe('the saved accounts of the first screen', () => {
  it('are the ones the agent holds no session for, said to be signed out once it has answered', () => {
    const cards: SavedAccountCard[] = savedButNotLive([saved('mara', 'tidewater.example:12349', 'Mara Lindqvist'), saved('mara.lindqvist', 'harbor.example:12349')], [live('mara', 'tidewater.example:12349')], true);
    expect(cards).toEqual([{ username: 'mara.lindqvist', server: 'harbor.example:12349', person: 'mara.lindqvist', workspace: null, state: 'out' }]);
  });

  it('claim nothing about an account before the agent has answered', () => {
    expect(savedButNotLive([saved('mara', 'tidewater.example:12349', 'Mara Lindqvist')], [], false))
      .toEqual([{ username: 'mara', server: 'tidewater.example:12349', person: 'Mara Lindqvist', workspace: null, state: null }]);
  });

  it('list an account once when the agent dialled its server by another spelling', () => {
    expect(savedButNotLive([saved('mara', 'tidewater.work.avarok.net')], [live('mara', 'wss://tidewater.work.avarok.net/')], true)).toEqual([]);
  });

  it('keep the same name on another server as its own account', () => {
    expect(savedButNotLive([saved('mara', 'harbor.example:12349')], [live('mara', 'tidewater.example:12349')], true)).toHaveLength(1);
  });

  it("carry the workspace's own name where this device remembers it from a sign-in, and none where it does not", () => {
    const cards: SavedAccountCard[] = savedButNotLive([saved('mara', 'tidewater.example:12349', 'Mara Lindqvist', 'Tidewater Labs'), saved('mara', 'harbor.example:12349', '', '  ')], [], true);
    expect(cards.map((card: SavedAccountCard): string | null => card.workspace)).toEqual(['Tidewater Labs', null]);
  });
});

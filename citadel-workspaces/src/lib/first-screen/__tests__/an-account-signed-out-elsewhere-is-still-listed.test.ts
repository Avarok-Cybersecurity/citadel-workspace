/**
 * "Welcome back" listed live sessions and the page's saved list only. Signing out from the page
 * drops the account from that list (it must: the list is what reconnects), so an account signed
 * out there, or one this browser never saved, vanished from the first screen while the agent still
 * held it and the menu bar listed it. Owner's report: johndoe and nologik, both signed out, both
 * on stealth.work.avarok.net; the page showed one card.
 *
 * The agent's own accounts (GetAccountInformation) are a source now: one with neither a live
 * session nor a saved record is a signed-out card. Pure: no mocks.
 */
import { describe, it, expect } from 'vitest';
import { signedOutCards, type SavedAccountCard } from '../saved-accounts';
import type { AgentAccount } from '@/lib/admission/account-servers';

const HOST: string = 'stealth.work.avarok.net';
const saved = (username: string, serverAddress: string, fullName: string = ''): { username: string; serverAddress: string; fullName: string } => ({ username, serverAddress, fullName });
let nextCid: bigint = 1n;
const agent = (username: string, server: string | null, fullName: string = ''): AgentAccount => ({ cid: nextCid++, username, server, fullName });
const live = (username: string, server_host: string): { username: string; server_address: string; server_host: string | null } => ({ username, server_address: `wss://${server_host}/`, server_host });

describe('the signed-out cards of the first screen', () => {
  it('list an account only the agent knows beside the one this browser saved, on the same host', () => {
    const cards: SavedAccountCard[] = signedOutCards([saved('johndoe', HOST, 'John Doe')], [agent('johndoe', HOST, 'John Doe'), agent('nologik', HOST)], [], true);
    expect(cards).toEqual([
      { username: 'johndoe', server: HOST, person: 'John Doe', workspace: null, state: 'out' },
      { username: 'nologik', server: HOST, person: 'nologik', workspace: null, state: 'out' },
    ]);
  });

  it('list an agent account once when the saved list spells its server as the dialled URL', () => {
    expect(signedOutCards([saved('johndoe', `wss://${HOST}/`)], [agent('johndoe', HOST)], [], true)).toHaveLength(1);
  });

  it('leave out an agent account that has a live session: its card is the session\'s', () => {
    expect(signedOutCards([], [agent('nologik', HOST)], [live('nologik', HOST)], true)).toEqual([]);
  });

  it('keep the same name on another host as its own account', () => {
    expect(signedOutCards([saved('mara', 'harbor.example')], [agent('mara', 'tidewater.example')], [], true)).toHaveLength(2);
  });

  it('use the name the agent stores for the person', () => {
    expect(signedOutCards([], [agent('nologik', HOST, 'Thomas')], [], true)[0].person).toBe('Thomas');
  });

  it('leave out an agent account with no recorded host: there is no server for its sign-in to name', () => {
    expect(signedOutCards([], [agent('old', null)], [], true)).toEqual([]);
  });

  it('claim nothing about an agent account before the agent has said which sessions it holds', () => {
    expect(signedOutCards([], [agent('nologik', HOST)], [], false)[0].state).toBeNull();
  });
});

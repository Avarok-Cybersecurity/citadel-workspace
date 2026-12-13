/**
 * Removing an account asks the server to delete it, and then deletes it from this device whatever
 * the server said: deleted, refused, unreachable or timed out. A signed-out account cannot be asked
 * (the SDK deletes only through a live session) and is deleted here alone. The toast says which.
 *
 * Pure: the IO is an in-memory agent that records what was asked of it (the flow's only boundary).
 */
import { describe, expect, it } from 'vitest';
import {
  deregisterFailureOutcome, removalToast, removeAccount,
  type RemoveAccountIO, type RemovalResult, type RemovalTarget, type ServerOutcome,
} from '../remove-account';

type Said = Exclude<ServerOutcome, 'not-asked'>;
interface Agent { io: RemoveAccountIO; calls: string[] }

/** `server`: what the server answers a Deregister. `claimRefusal`: another window holds the session. */
function agent(server: Said, opts: { claimRefusal?: string; localRefusal?: string } = {}): Agent {
  const calls: string[] = [];
  const io: RemoveAccountIO = {
    claim: async (cid: bigint): Promise<string | null> => { calls.push(`claim ${cid}`); return opts.claimRefusal ?? null; },
    deregister: async (cid: bigint, timeoutMs: number): Promise<Said> => { calls.push(`deregister ${cid} within ${timeoutMs}`); return server; },
    disconnect: async (cid: bigint): Promise<void> => { calls.push(`disconnect ${cid}`); },
    removeFromAgent: async (cid: bigint): Promise<void> => {
      calls.push(`remove ${cid} from the agent`);
      if (opts.localRefusal !== undefined) throw new Error(opts.localRefusal);
    },
    removeSavedRecord: async (username: string, server: string): Promise<void> => { calls.push(`drop saved ${username}@${server}`); },
    removed: (): void => { calls.push('lists told'); },
    log: (): void => undefined,
  };
  return { io, calls };
}

const SIGNED_IN: RemovalTarget = { username: 'nologik', server: 'stealth.work.avarok.net', cid: 7n, signedIn: true };
const SIGNED_OUT: RemovalTarget = { ...SIGNED_IN, signedIn: false };
// Test value: any bound; the flow passes the configured one through unchanged.
const BOUND: number = 35_000;
const LOCAL: string[] = ['remove 7 from the agent', 'drop saved nologik@stealth.work.avarok.net', 'lists told'];

describe('removing a signed-in account', () => {
  it('deregisters it, then deletes it here', async () => {
    const { io, calls } = agent('deregistered');
    const result: RemovalResult = await removeAccount(io, SIGNED_IN, BOUND);
    expect(result).toEqual({ server: 'deregistered', local: { removed: true } });
    expect(calls).toEqual(['claim 7', 'deregister 7 within 35000', ...LOCAL]);
  });

  it.each<Said>(['refused', 'unreachable', 'timed-out'])('signs it out and still deletes it here when the server %s', async (said: Said) => {
    const { io, calls } = agent(said);
    const result: RemovalResult = await removeAccount(io, SIGNED_IN, BOUND);
    expect(result).toEqual({ server: said, local: { removed: true } });
    expect(calls).toEqual(['claim 7', 'deregister 7 within 35000', 'disconnect 7', ...LOCAL]);
  });

  it('does not ask the server for a session another window holds, and still deletes it here', async () => {
    const { io, calls } = agent('deregistered', { claimRefusal: 'open in another window' });
    expect((await removeAccount(io, SIGNED_IN, BOUND)).server).toBe('not-asked');
    expect(calls).toEqual(['claim 7', ...LOCAL]);
  });
});

describe('removing a signed-out account', () => {
  it('deletes it here without asking the server', async () => {
    const { io, calls } = agent('deregistered');
    expect(await removeAccount(io, SIGNED_OUT, BOUND)).toEqual({ server: 'not-asked', local: { removed: true } });
    expect(calls).toEqual(LOCAL);
  });

  it('keeps the saved record when the agent refuses, and says why', async () => {
    const { io, calls } = agent('deregistered', { localRefusal: 'the account is signed in here' });
    expect(await removeAccount(io, SIGNED_OUT, BOUND)).toEqual({ server: 'not-asked', local: { removed: false, reason: 'the account is signed in here' } });
    expect(calls).toEqual(['remove 7 from the agent']);
  });
});

describe('what the toast says', () => {
  const said = (server: ServerOutcome): string => removalToast({ server, local: { removed: true } }).title;
  it('says removed only when the server deleted it', () => {
    expect(said('deregistered')).toBe('Account removed');
    expect(removalToast({ server: 'deregistered', local: { removed: true } }).failed).toBe(false);
  });
  it('says the server could not be reached when it could not, or did not answer', () => {
    expect(said('unreachable')).toBe("Removed from this device; the server couldn't be reached, so the account may still exist there");
    expect(said('timed-out')).toBe(said('unreachable'));
  });
  it('says the server refused when it refused', () => {
    expect(said('refused')).toBe('Removed from this device; the server refused to delete the account, so it still exists there');
  });
  it('says the server was not asked when it was not', () => {
    expect(said('not-asked')).toMatch(/^Removed from this device; it wasn't signed in here, so the server wasn't asked/);
  });
  it('says the device kept it when the agent refused', () => {
    expect(removalToast({ server: 'refused', local: { removed: false, reason: 'busy' } })).toEqual({ title: "Couldn't remove the account from this device", description: 'busy', failed: true });
  });
});

describe("the agent's DeregisterFailure, read", () => {
  it.each<[string, Said]>([
    ['The server refused to deregister this account', 'refused'],
    ['No answer to the deregistration within 30s; the account may still exist', 'timed-out'],
    ['Deregister request timed out', 'timed-out'],
    ['The deregistration ended without an answer', 'unreachable'],
    ['Failed to deregister: connection reset', 'unreachable'],
    ['the connection to the Citadel agent was lost', 'unreachable'],
  ])('%s -> %s', (message: string, outcome: Said) => {
    expect(deregisterFailureOutcome(message)).toBe(outcome);
  });
});

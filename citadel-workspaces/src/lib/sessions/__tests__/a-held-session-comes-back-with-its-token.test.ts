/**
 * A session this browser holds comes back with its token: the agent gives a held
 * session that has no window to no bare claim, so the claim that is refused that
 * way presents the remembered token. A browser without one is offered the
 * sign-in. A session claimed without a token is held from then on.
 *
 * Stood in: the agent socket (claims, attaches and holds answered as the agent
 * does), and `storage-utils`, by a Map through `structuredClone` -- jsdom has
 * no IndexedDB. The token is sealed and opened with real WebCrypto by the
 * production join-token code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Command = Record<string, { session_cid: bigint; proof?: unknown }>;
const h: { commands: Command[]; held: boolean; storedWhenPresented: boolean | null; kept: Map<string, unknown>; knowsHold: boolean } = vi.hoisted(() => ({
  commands: [], held: true, storedWhenPresented: null, kept: new Map<string, unknown>(), knowsHold: true,
}));
const TOKEN: Uint8Array = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);

vi.mock('@/lib/storage-utils', () => {
  const raw: Map<string, unknown> = h.kept;
  return {
    dbGet: async (_s: string, k: string): Promise<unknown> => structuredClone(raw.get(k)),
    dbPut: async (_s: string, k: string, v: unknown): Promise<void> => { raw.set(k, structuredClone(v)); },
    dbDelete: async (_s: string, k: string): Promise<void> => { raw.delete(k); },
  };
});

vi.mock('@/lib/websocket-service', async () => {
  const { eventEmitter } = await import('@/lib/event-emitter');
  return {
    websocketService: {
      // As the one sender of a claim does (websocket/session-management.ts): a refusal passes `joinHeld`.
      claimSession: async (cid: bigint): Promise<{ success: boolean; joinedWithToken?: boolean }> => {
        if (!h.held) return { success: true };
        const { joinHeld } = await import('../held-session');
        await joinHeld(cid, new Error(`Session ${cid} is held: it is joined with its token or by signing in (not orphaned)`));
        return { success: true, joinedWithToken: true };
      },
      sendRequest: async (request: Record<string, unknown>): Promise<void> => {
        const body: { request_id: string; management_command: Command } = request.ConnectionManagement as { request_id: string; management_command: Command };
        // Packages built before the request cannot encode it: the send itself fails.
        if ('HoldSession' in body.management_command && !h.knowsHold) throw new Error('unknown variant `HoldSession`');
        h.commands.push(body.management_command);
        if ('AttachSession' in body.management_command && h.storedWhenPresented === null) h.storedWhenPresented = h.kept.size > 0;
        const answer: Record<string, unknown> = { SessionAttached: { cid: 7n, role: 'Primary', token: TOKEN, request_id: body.request_id } };
        queueMicrotask(() => eventEmitter.emit('websocket-message', answer));
      },
    },
  };
});

import { claimSessionForThisTab } from '../claim-session';
import { joinHeld } from '../held-session';
import { browserAttach, earnOpenerToken } from '../attach-session';
import { rememberJoin, recallJoin, forgetJoin, browserJoinTokens } from '../join-token';
import { greetAs } from '@/lib/agent-conversations/__tests__/agent-greeting';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

beforeEach(async () => {
  h.commands = [];
  h.held = true;
  h.knowsHold = true;
  await forgetJoin(browserJoinTokens, 7n);
  await greetAs();
});

describe('a held session that no connection has', () => {
  it('comes back with the token this browser kept', async () => {
    await rememberJoin(browserJoinTokens, 7n, Uint8Array.from(TOKEN));
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'claimed' });
    expect(h.commands[0]).toEqual({ AttachSession: { session_cid: 7n, proof: { Token: TOKEN }, security_key: false } });
  });

  // The agent keeps a few tokens per session, oldest out: a load that asked for one each time
  // would push out the token another browser, with a store of its own, comes back with.
  it('asks for no further token, however often the page loads', async () => {
    await rememberJoin(browserJoinTokens, 7n, Uint8Array.from(TOKEN));
    for (let load: number = 0; load < 9; load++) expect(await claimSessionForThisTab(7n)).toEqual({ status: 'claimed' });
    await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 20); });
    expect(h.commands.filter((command: Command): boolean => 'HoldSession' in command)).toEqual([]);
    expect(h.commands).toHaveLength(9);
  });

  it('is offered for sign-in to a browser that kept no token, and nothing is sent', async () => {
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'held-by-another-connection' });
    expect(h.commands).toEqual([]);
  });

  it('is refused, without a token, in words no reader takes for another connection having it', async () => {
    const refusal: Error = new Error('Session 7 is held: it is joined with its token or by signing in (not orphaned)');
    const told: unknown = await joinHeld(7n, refusal).then((): null => null, (error: unknown): unknown => error);
    expect(String(told)).toMatch(/Session 7 is held, and this browser kept no token/);
    expect(String(told)).not.toMatch(/not orphaned|in use by another connection/);
  });

  it('leaves any other refusal as it came', async () => {
    const other: Error = new Error('Session 7 is not orphaned');
    await expect(joinHeld(7n, other)).rejects.toBe(other);
    expect(h.commands).toEqual([]);
  });
});

describe('a session claimed without a token', () => {
  // The agent holds the session when the token is presented: the page presents it once it is
  // stored, so a page closed in between left a session that is claimed, not one to sign in to.
  it('is held from then on: its token is kept, and then presented', async () => {
    h.held = false;
    h.storedWhenPresented = null;
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'claimed' });
    await vi.waitFor(() => { expect(h.commands).toHaveLength(2); });
    expect(h.commands).toEqual([
      { HoldSession: { session_cid: 7n } },
      { AttachSession: { session_cid: 7n, proof: { Token: TOKEN }, security_key: false } },
    ]);
    expect(h.storedWhenPresented).toBe(true);
    expect(await recallJoin(browserJoinTokens, 7n)).toEqual(TOKEN);
  });
});

describe('a page whose agent packages are from before the request', () => {
  it('is given a token for the password it signed in with, as before', async () => {
    h.knowsHold = false;
    await earnOpenerToken(browserAttach, 7n, 'the password');
    expect(h.commands).toEqual([
      { AttachSession: { session_cid: 7n, proof: { Password: new TextEncoder().encode('the password') }, security_key: false } },
    ]);
    expect(await recallJoin(browserJoinTokens, 7n)).toEqual(TOKEN);
  });

  it('has no token after a sign-in without a password, and a claim still succeeds', async () => {
    h.knowsHold = false;
    h.held = false;
    await earnOpenerToken(browserAttach, 7n, null);
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'claimed' });
    await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 20); });
    expect(h.commands).toEqual([]);
    expect(await recallJoin(browserJoinTokens, 7n)).toBeNull();
  });
});

/** Every `.ts`/`.tsx` under `dir` that is not a test. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): string[] => {
    const path: string = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('a claim', () => {
  it('is put on the wire in one place, the one that presents the token', () => {
    const src: string = join(__dirname, '..', '..', '..');
    const senders: string[] = sources(src)
      .filter((path: string): boolean => /\bClaimSession\s*:\s*\{/.test(readFileSync(path, 'utf8')))
      .map((path: string): string => path.slice(src.length + 1));
    expect(senders).toEqual(['lib/websocket/session-management.ts']);
    expect(readFileSync(join(src, 'lib/websocket/session-management.ts'), 'utf8')).toMatch(/joinHeld\(/);
  });
});

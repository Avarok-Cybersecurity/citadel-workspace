/**
 * After "Move it here instead", a window that had joined came back with one click (its join
 * token), but the window that opened the account was asked for its password again: only a join
 * earned a token. Right after a password sign-in it now earns one too, proving the password it
 * was just given. The agent checks that against the password the session was opened with, so
 * nothing is asked of the server and no key is asked for. Where the agent says no (0.15.20, for a
 * session a key opened), the sign-in goes on and no token is kept.
 *
 * Real WebCrypto and request path; the stand-ins are the token store (a Map) and the agent.
 */
import { describe, it, expect } from 'vitest';
import { earnOpenerToken, joinWithRememberedToken, type AttachDeps } from '../attach-session';
import { recallJoin, type JoinTokenStorage } from '../join-token';
import { eventEmitter } from '@/lib/event-emitter';
import type { ConfigCommand } from 'citadel-workspace-client-ts';

const CID: bigint = 5151n;
const TOKEN: Uint8Array = Uint8Array.from({ length: 32 }, (_, i: number) => (i * 5 + 1) % 256);

function memory(): JoinTokenStorage {
  const raw: Map<string, unknown> = new Map();
  return {
    get: async (k: string) => raw.get(k),
    put: async (k: string, v: unknown): Promise<void> => { raw.set(k, v); },
    delete: async (k: string): Promise<void> => { raw.delete(k); },
  };
}

type Attach = Extract<ConfigCommand, { AttachSession: unknown }>['AttachSession'];
const asked: Attach[] = [];

function agent(tokens: JoinTokenStorage, accepts: string | null): AttachDeps {
  return {
    tokens,
    tokensOfTheOther: { get: async () => undefined, put: async () => undefined, delete: async () => undefined },
    send: async (request: Record<string, unknown>): Promise<void> => {
      const body: { request_id: string; management_command: { AttachSession: Attach } } =
        request.ConnectionManagement as { request_id: string; management_command: { AttachSession: Attach } };
      const attach: Attach = body.management_command.AttachSession;
      asked.push(attach);
      const ok: boolean = 'Token' in attach.proof
        || (accepts !== null && new TextDecoder().decode(attach.proof.Password) === accepts);
      const answer: Record<string, unknown> = ok
        ? { SessionAttached: { cid: CID, role: 'Primary', token: TOKEN, request_id: body.request_id } }
        : { ConnectionManagementFailure: { cid: CID, error: 'The password does not match this session', request_id: body.request_id } };
      queueMicrotask(() => eventEmitter.emit('websocket-message', answer));
    },
  };
}

describe('the window that opened the account', () => {
  it('earns a token with the password it signed in with, and comes back with it alone', async () => {
    const store: JoinTokenStorage = memory();
    await earnOpenerToken(agent(store, 'correct horse'), CID, 'correct horse');
    expect(asked.at(-1)?.security_key).toBe(false);
    expect(await recallJoin(store, CID)).not.toBeNull();
    expect(await joinWithRememberedToken(agent(store, null), CID)).toBe(true);
  });

  it('signs in all the same where the agent will not give it one', async () => {
    const store: JoinTokenStorage = memory();
    await expect(earnOpenerToken(agent(store, null), CID, 'correct horse')).resolves.toBeUndefined();
    expect(await recallJoin(store, CID)).toBeNull();
  });
});

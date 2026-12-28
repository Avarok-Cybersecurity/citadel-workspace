/**
 * Opening a session another window holds, here too (agent 0.8.6).
 *
 * The password joins once and earns a token; the token is kept sealed, and
 * joins again later without asking. Real WebCrypto and the real request path;
 * the stand-ins are the IndexedDB store (a Map) and the agent, which answers
 * on the app's event emitter the way it does on the socket.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openChallenges } from '@/lib/sign-in/challenge-watch';
import { joinWithProof, joinWithRememberedToken, NOT_JOINED_COPY, type AttachDeps, type JoinProof } from '../attach-session';
import { rememberJoin, recallJoin, type JoinTokenStorage } from '../join-token';
import { eventEmitter } from '@/lib/event-emitter';

const CID: bigint = 4242n;
const TOKEN: number[] = Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256);

function memory(): JoinTokenStorage & { raw: Map<string, unknown> } {
  const raw: Map<string, unknown> = new Map();
  return {
    raw,
    get: async (k: string) => raw.get(k),
    put: async (k: string, v: unknown): Promise<void> => { raw.set(k, v); },
    delete: async (k: string): Promise<void> => { raw.delete(k); },
  };
}

const typed = (password: string): JoinProof => ({ password, securityKey: false });

type Proof = { Password?: Uint8Array; Token?: Uint8Array };
let proofs: Proof[] = [];
let agent: (proof: Proof) => Record<string, unknown> = () => ({});

/** The page was on one agent only. */
const NONE: JoinTokenStorage = { get: async () => undefined, put: async () => undefined, delete: async () => undefined };

function deps(tokens: JoinTokenStorage): AttachDeps {
  return {
    tokens,
    tokensOfTheOther: NONE,
    send: async (request: Record<string, unknown>): Promise<void> => {
      const body: { request_id: string; management_command: { AttachSession: { session_cid: bigint; proof: Proof } } } = (request.ConnectionManagement as { request_id: string; management_command: { AttachSession: { session_cid: bigint; proof: Proof } } });
      expect(body.management_command.AttachSession.session_cid).toBe(CID);
      const proof: Proof = body.management_command.AttachSession.proof;
      proofs.push(proof);
      queueMicrotask(() => eventEmitter.emit('websocket-message', withId(agent(proof), body.request_id)));
    },
  };
}

function withId(answer: Record<string, unknown>, id: string): Record<string, unknown> {
  const [variant, body] = Object.entries(answer)[0] as [string, Record<string, unknown>];
  return { [variant]: { ...body, request_id: id } };
}

const accepts = (password: string) => (proof: Proof): Record<string, unknown> => {
  const ok: boolean = proof.Password
    ? new TextDecoder().decode(proof.Password) === password
    : proof.Token !== undefined && Array.from(proof.Token).join(',') === TOKEN.join(',');
  return ok
    ? { SessionAttached: { cid: CID, role: 'Secondary', token: Uint8Array.from(TOKEN) } }
    : { ConnectionManagementFailure: { cid: CID, error: proof.Password ? 'The password does not match this session' : "This browser's session token is not valid any more" } };
};

beforeEach(() => { proofs = []; });

describe('opening a session here too', () => {
  it('joins with the password, then again with the token alone', async () => {
    const store: JoinTokenStorage & { raw: Map<string, unknown> } = memory();
    agent = accepts('correct horse');
    expect(await joinWithProof(deps(store), CID, typed('correct horse'))).toBe('Secondary');
    expect(await joinWithRememberedToken(deps(store), CID)).toBe(true);
    expect(proofs[1]).toEqual({ Token: Uint8Array.from(TOKEN) });
  });

  it('reports a wrong password and remembers nothing', async () => {
    const store: JoinTokenStorage & { raw: Map<string, unknown> } = memory();
    agent = accepts('correct horse');
    await expect(joinWithProof(deps(store), CID, typed('wrong'))).rejects.toThrow(NOT_JOINED_COPY);
    expect(await joinWithRememberedToken(deps(store), CID)).toBe(false);
    expect(proofs).toHaveLength(1);
  });

  it('forgets a token the agent no longer honours, and asks again', async () => {
    const store: JoinTokenStorage & { raw: Map<string, unknown> } = memory();
    agent = accepts('correct horse');
    await joinWithProof(deps(store), CID, typed('correct horse'));
    agent = (): Record<string, unknown> => ({ ConnectionManagementFailure: { cid: CID, error: "This browser's session token is not valid any more" } });
    expect(await joinWithRememberedToken(deps(store), CID)).toBe(false);
    expect(await recallJoin(store, CID)).toBeNull();
  });

  it("shows the agent's newer refusals as they are written", async () => {
    agent = (): Record<string, unknown> => ({ ConnectionManagementFailure: { cid: CID, error: 'The password could not be checked: the server did not answer.' } });
    await expect(joinWithProof(deps(memory()), CID, typed('pw'))).rejects.toThrow('The password could not be checked');
  });

  it('a key alone is offered with no password, its touch shown here and waited for', async () => {
    vi.useFakeTimers();
    try {
      const sent: Record<string, unknown>[] = [];
      const joined: Promise<string> = joinWithProof({ tokens: memory(), tokensOfTheOther: NONE, send: async (r): Promise<void> => { sent.push(r); } }, CID, { password: null, securityKey: true });
      await vi.advanceTimersByTimeAsync(0);
      const body: { request_id: string; management_command: { AttachSession: { proof: Proof; security_key: boolean } } } = sent[0].ConnectionManagement as { request_id: string; management_command: { AttachSession: { proof: Proof; security_key: boolean } } };
      expect(body.management_command.AttachSession.security_key).toBe(true);
      expect(body.management_command.AttachSession.proof.Password).toHaveLength(0);
      const challenge: { challenge_id: string; request_id: string; cid: bigint; expires_in_ms: bigint } = { challenge_id: 'c', request_id: body.request_id, cid: 0n, expires_in_ms: 60000n };
      eventEmitter.emit('websocket-message', { SecurityKeyChallengeNotification: challenge });
      expect(openChallenges()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(80_000);
      eventEmitter.emit('websocket-message', withId({ SessionAttached: { cid: CID, role: 'Secondary', token: Uint8Array.from(TOKEN) } }, body.request_id));
      vi.useRealTimers();
      expect(await joined).toBe('Secondary');
      expect(openChallenges()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not ask without a token', async () => {
    expect(await joinWithRememberedToken(deps(memory()), CID)).toBe(false);
    expect(proofs).toEqual([]);
  });
});

describe('the remembered token', () => {
  it('is never stored as plaintext, under a key nothing can export', async () => {
    const store: JoinTokenStorage & { raw: Map<string, unknown> } = memory();
    await rememberJoin(store, CID, Uint8Array.from(TOKEN));
    const plaintext: string = TOKEN.slice(0, 8).join(',');
    for (const value of store.raw.values()) {
      const sealed: unknown = (value as { sealed?: unknown }).sealed;
      if (sealed instanceof ArrayBuffer) expect(Array.from(new Uint8Array(sealed)).join(',')).not.toContain(plaintext);
      if (Object.prototype.toString.call(value) === '[object CryptoKey]') {
        expect((value as CryptoKey).extractable).toBe(false);
        await expect(crypto.subtle.exportKey('raw', value as CryptoKey)).rejects.toThrow();
      }
    }
    expect(Array.from((await recallJoin(store, CID)) ?? [])).toEqual(TOKEN);
  });

  it('opens only as the session it was sealed for', async () => {
    const store: JoinTokenStorage & { raw: Map<string, unknown> } = memory();
    await rememberJoin(store, CID, Uint8Array.from(TOKEN));
    // Another session's slot, holding this session's sealed token: refused, and dropped.
    store.raw.set('multi-window:join-token:7', store.raw.get(`multi-window:join-token:${CID}`));
    expect(await recallJoin(store, 7n)).toBeNull();
    expect(store.raw.has('multi-window:join-token:7')).toBe(false);
  });
});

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
const h: { commands: Command[]; held: boolean } = vi.hoisted(() => ({ commands: [], held: true }));
const TOKEN: Uint8Array = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);

vi.mock('@/lib/storage-utils', () => {
  const raw: Map<string, unknown> = new Map();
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
      claimSession: async (cid: bigint): Promise<void> => {
        if (h.held) throw new Error(`Session ${cid} is held: it is joined with its token or by signing in`);
      },
      sendRequest: async (request: Record<string, unknown>): Promise<void> => {
        const body: { request_id: string; management_command: Command } = request.ConnectionManagement as { request_id: string; management_command: Command };
        h.commands.push(body.management_command);
        const answer: Record<string, unknown> = { SessionAttached: { cid: 7n, role: 'Primary', token: TOKEN, request_id: body.request_id } };
        queueMicrotask(() => eventEmitter.emit('websocket-message', answer));
      },
    },
  };
});

import { claimSessionForThisTab } from '../claim-session';
import { rememberJoin, recallJoin, forgetJoin, browserJoinTokens } from '../join-token';
import { greetAs } from '@/lib/agent-conversations/__tests__/agent-greeting';

beforeEach(async () => {
  h.commands = [];
  h.held = true;
  await forgetJoin(browserJoinTokens, 7n);
  await greetAs();
});

describe('a held session that has no window', () => {
  it('comes back with the token this browser kept', async () => {
    await rememberJoin(browserJoinTokens, 7n, Uint8Array.from(TOKEN));
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'claimed' });
    expect(h.commands).toEqual([{ AttachSession: { session_cid: 7n, proof: { Token: TOKEN }, security_key: false } }]);
  });

  it('is offered for sign-in to a browser that kept no token, and nothing is sent', async () => {
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'held-by-another-connection' });
    expect(h.commands).toEqual([]);
  });
});

describe('a session claimed without a token', () => {
  it('is held from then on, and its token kept', async () => {
    h.held = false;
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'claimed' });
    await vi.waitFor(async () => {
      expect(await recallJoin(browserJoinTokens, 7n)).toEqual(TOKEN);
    });
    expect(h.commands).toEqual([{ HoldSession: { session_cid: 7n } }]);
  });
});

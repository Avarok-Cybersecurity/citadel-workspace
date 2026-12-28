/**
 * A browser that opened a session here too joins it again on its own: the
 * claim that finds the session held elsewhere presents the remembered token
 * and adopts, rather than offering the takeover. Only an agent that hosts the
 * account is asked; an older one knows no tokens and is not sent any.
 *
 * Stood in: the agent socket (claims and attaches answered as the agent
 * does), and `storage-utils`, by a Map through `structuredClone` -- jsdom has
 * no IndexedDB, and that is what IndexedDB does to a value. The token is
 * sealed and opened with real WebCrypto by the production join-token code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h: { attaches: unknown[]; honoursToken: boolean; honours: readonly number[] | null } = vi.hoisted(() => ({ attaches: [], honoursToken: true, honours: null }));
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
      claimSession: async (cid: bigint, onlyIfOrphaned: boolean): Promise<void> => {
        throw new Error(onlyIfOrphaned ? `Session ${cid} is not orphaned` : `Session ${cid} is in use by another connection`);
      },
      sendRequest: async (request: Record<string, unknown>): Promise<void> => {
        const body: { request_id: string; management_command: { AttachSession: { proof: { Token: Uint8Array } } } } = request.ConnectionManagement as { request_id: string; management_command: { AttachSession: { proof: { Token: Uint8Array } } } };
        h.attaches.push(body.management_command.AttachSession.proof);
        const answer: Record<string, unknown> = h.honoursToken && (h.honours === null || Array.from(body.management_command.AttachSession.proof.Token).join() === h.honours.join())
          ? { SessionAttached: { cid: 7n, role: 'Secondary', token: TOKEN, request_id: body.request_id } }
          : { ConnectionManagementFailure: { cid: 7n, error: "This browser's session token is not valid any more", request_id: body.request_id } };
        queueMicrotask(() => eventEmitter.emit('websocket-message', answer));
      },
    },
  };
});

import { claimSessionForThisTab } from '../claim-session';
import { rememberJoin, recallJoin, browserJoinTokens, inPageJoinTokens } from '../join-token';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { greetAs } from '@/lib/agent-conversations/__tests__/agent-greeting';

beforeEach(() => { h.attaches = []; h.honoursToken = true; h.honours = null; agentMode.set('loopback'); });

describe('a session held by another window', () => {
  it('is joined again with the remembered token, and adopted', async () => {
    await greetAs();
    await rememberJoin(browserJoinTokens, 7n, Uint8Array.from(TOKEN));
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'already-active' });
    expect(h.attaches).toEqual([{ Token: TOKEN }]);
  });

  // The page ran the account itself while the installed agent hung, and earned a token there.
  it('is joined with the installed agent’s own token after the browser’s agent gave one', async () => {
    await greetAs();
    const other: Uint8Array = Uint8Array.of(1, 1, 1);
    await rememberJoin(browserJoinTokens, 7n, Uint8Array.from(TOKEN));
    await rememberJoin(inPageJoinTokens, 7n, other);
    h.honours = Array.from(TOKEN);
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'already-active' });
    expect(h.attaches).toEqual([{ Token: TOKEN }]);
    // A session the hand-over brought is held by the token the browser's agent gave.
    h.honours = Array.from(other);
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'already-active' });
    expect(await recallJoin(inPageJoinTokens, 7n)).toEqual(other);
  });

  it('is offered, not adopted, when the agent no longer honours the token', async () => {
    await greetAs();
    await rememberJoin(browserJoinTokens, 7n, Uint8Array.from(TOKEN));
    h.honoursToken = false;
    expect(await claimSessionForThisTab(7n)).toEqual({ status: 'held-by-another-connection' });
  });

});

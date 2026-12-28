/**
 * A held session is carried by the connection that replaces the one it was on.
 *
 * The agent gives a held session that has no connection to this browser's token, not to a
 * claim (connection_management_hold.rs). The leader's connection is replaced when the leader
 * tab closes and another is promoted, and when its socket drops and re-opens (a laptop waking,
 * an agent restart); each time it claims every tab's session again. For a held session that
 * claim is refused, the token is presented, and the session's requests are answered on the
 * new connection without a reload.
 *
 * Real: the service singleton and the installer wired to it (websocket-service/index.ts), the
 * socket's creation and teardown, the instance manager and its registry, the inbound router
 * and request/response matching, the event bus, and the token store's sealing (WebCrypto).
 * Stood in, each because it cannot exist in vitest: the WASM WorkspaceClient, by a socket that
 * answers as the agent does (a claim of a held session refused, an attach with the token
 * joined); IndexedDB, by storage-utils over a Map; and every timer, as in
 * the-leader-claims-on-a-connection-that-is-ready.test.ts.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const socket: { sent: Array<Record<string, unknown>>; opened: number } = vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  return { sent: [], opened: 0 };
});
const deviceStore: Map<string, unknown> = vi.hoisted((): Map<string, unknown> => new Map<string, unknown>());
/** A socket opens over the network, never within the same turn of the event loop. */
const OPEN_TAKES_MS: number = 20;

vi.mock('@/lib/storage-utils', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  dbGet: async (_store: string, key: string): Promise<unknown> => structuredClone(deviceStore.get(key)),
  dbPut: async (_store: string, key: string, value: unknown): Promise<void> => { deviceStore.set(key, structuredClone(value)); },
  dbDelete: async (_store: string, key: string): Promise<void> => { deviceStore.delete(key); },
}));

vi.mock('citadel-workspace-client-ts', async (importOriginal: () => Promise<typeof import('citadel-workspace-client-ts')>) => {
  const real: typeof import('citadel-workspace-client-ts') = await importOriginal();
  class FakeSocket {
    private readonly handler: (message: unknown) => void;
    constructor(config: { messageHandler: (message: unknown) => void }) { this.handler = config.messageHandler; }
    async init(): Promise<void> {
      await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, OPEN_TAKES_MS); });
      socket.opened += 1;
      this.handler({ ServiceConnectionAccepted: { cid: 0n, request_id: null } });
    }
    private declared: ((message: unknown) => unknown) | null = null;
    private answerDeclaration: ((value: unknown) => void) | null = null;
    /** The declaration's answer, as every agent gives one. */
    nextResponse<T>(extract: (message: unknown) => T | undefined): Promise<T> {
      this.declared = extract;
      return new Promise<T>((resolve: (value: T) => void): void => { this.answerDeclaration = resolve as (value: unknown) => void; });
    }
    async sendDirectToInternalService(request: Record<string, unknown>): Promise<void> {
      socket.sent.push(request);
      const declaring: { request_id: string; management_command: { DeclareCapabilities?: unknown } } | undefined =
        request.ConnectionManagement as { request_id: string; management_command: { DeclareCapabilities?: unknown } } | undefined;
      if (declaring?.management_command.DeclareCapabilities !== undefined) {
        this.answerDeclaration?.(this.declared?.({ AgentCapabilities: { request_id: declaring.request_id } }));
        return;
      }
      const management: { request_id: string; management_command: { ClaimSession?: { session_cid: bigint } } } | undefined =
        request.ConnectionManagement as { request_id: string; management_command: { ClaimSession?: { session_cid: bigint } } } | undefined;
      const claim: { session_cid: bigint } | undefined = management?.management_command.ClaimSession;
      if (management && claim) {
        // Held, and no connection has it: refused as the agent refuses it.
        const error: string = `Session ${claim.session_cid} is held: it is joined with its token or by signing in (not orphaned)`;
        queueMicrotask((): void => this.handler({ ConnectionManagementFailure: { request_id: management.request_id, cid: claim.session_cid, error } }));
      }
      const attach: { session_cid: bigint; proof: { Token?: Uint8Array } } | undefined =
        (management?.management_command as { AttachSession?: { session_cid: bigint; proof: { Token?: Uint8Array } } } | undefined)?.AttachSession;
      if (management && attach?.proof.Token) {
        const token: Uint8Array = attach.proof.Token;
        queueMicrotask((): void => this.handler({ SessionAttached: { request_id: management.request_id, cid: attach.session_cid, role: 'Primary', token } }));
      }
    }
    stopMessageProcessing(): void {}
    async close(): Promise<void> {}
    /** The service records the page's wire-types hash once the client exists (types-step.ts). */
    typesHash(): string { return 'a'.repeat(64); }
  }
  return { ...real, WorkspaceClient: FakeSocket };
});

import { websocketService } from '@/lib/websocket-service';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { eventEmitter } from '@/lib/event-emitter';
import { startInstanceCoordination, stopInstanceCoordination } from '@/lib/multi-instance';
import { rememberJoin, forgetJoin, browserJoinTokens } from '@/lib/sessions/join-token';

const OWN_CID: bigint = 901n;
const OTHER_CID: bigint = 902n;

function claimedOnTheSocket(): bigint[] {
  return socket.sent
    .map((r: Record<string, unknown>) => (r.ConnectionManagement as { management_command?: { ClaimSession?: { session_cid: bigint } } } | undefined)?.management_command?.ClaimSession?.session_cid)
    .filter((cid: bigint | undefined): cid is bigint => cid !== undefined);
}

/** The sessions this connection joined with their tokens. */
function joinedOnTheSocket(): bigint[] {
  return socket.sent
    .map((r: Record<string, unknown>) => (r.ConnectionManagement as { management_command?: { AttachSession?: { session_cid: bigint; proof: { Token?: Uint8Array } } } } | undefined)?.management_command?.AttachSession)
    .filter((attach: { session_cid: bigint; proof: { Token?: Uint8Array } } | undefined): attach is { session_cid: bigint; proof: { Token: Uint8Array } } => attach?.proof.Token !== undefined)
    .map((attach: { session_cid: bigint }): bigint => attach.session_cid);
}

const failedClaims: string[] = [];
const realConsoleError: typeof console.error = console.error;

beforeAll(async (): Promise<void> => {
  // As main.tsx does at boot: the channel replays a proxied request to a new leader.
  startInstanceCoordination();
  console.error = (...args: unknown[]): void => {
    if (String(args[0]).includes('FollowerSessionClaims')) failedClaims.push(args.map(String).join(' '));
  };
  // This tab boots as a follower of another tab, holding a session of its own.
  instanceManager.registerInstance(instanceManager.instanceId, OWN_CID);
  instanceManager.registerInstance('other-tab', OTHER_CID);
  eventEmitter.emit('instance:leader-changed', { isLeader: false, leaderId: 'other-tab' });
  await websocketService.init();
  expect(websocketService.client).toBeNull();
  // Both tabs held their sessions, and the browser kept each token.
  for (const cid of [OWN_CID, OTHER_CID]) await rememberJoin(browserJoinTokens, cid, Uint8Array.of(Number(cid % 251n), 2, 3, 4));
});

afterAll((): void => {
  stopInstanceCoordination();
  console.error = realConsoleError;
  vi.useRealTimers();
});

describe('held sessions, when the connection that carried them is replaced', () => {
  it('are joined with their tokens by the tab promoted when the leader tab closes', async () => {
    eventEmitter.emit('instance:leader-changed', { isLeader: true, leaderId: instanceManager.instanceId });

    await vi.waitFor((): void => { expect(joinedOnTheSocket().sort()).toEqual([OWN_CID, OTHER_CID]); });
    expect(claimedOnTheSocket().sort()).toEqual([OWN_CID, OTHER_CID]);
    expect(failedClaims).toEqual([]);
  });

  it('are joined again on the socket that replaces a dropped one', async () => {
    socket.sent.length = 0;
    failedClaims.length = 0;
    eventEmitter.emit('websocket-disconnected', { reason: 'WebSocket communication task ended' });

    await vi.waitFor((): void => { expect(socket.opened).toBe(2); }, { timeout: 5000 });
    await vi.waitFor((): void => { expect(joinedOnTheSocket().sort()).toEqual([OWN_CID, OTHER_CID]); });
    expect(failedClaims).toEqual([]);
  });

  it('are reported, and not taken for carried, when the browser kept no token', async () => {
    for (const cid of [OWN_CID, OTHER_CID]) await forgetJoin(browserJoinTokens, cid);
    socket.sent.length = 0;
    failedClaims.length = 0;
    eventEmitter.emit('websocket-disconnected', { reason: 'WebSocket communication task ended' });

    await vi.waitFor((): void => { expect(socket.opened).toBe(3); }, { timeout: 5000 });
    await vi.waitFor((): void => { expect(failedClaims.length).toBe(2); });
    expect(joinedOnTheSocket()).toEqual([]);
  });
});

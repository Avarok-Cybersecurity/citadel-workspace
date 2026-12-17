/**
 * The WorkspaceTurn port over the real inbound stream: what it sends, which answer it takes, and
 * that it asks one thing at a time so an answer is the answer to the request it sent.
 *
 * Real: the port, the event emitter, the envelope narrowing and the workspace response extraction.
 * Stood in: `send` alone, the WebSocket service's sendWorkspaceRequest, because there is no agent
 * or workspace server in a unit test; it records each request and plays the server's answer onto
 * the bus the way the agent's MessageNotification arrives.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceTurnRefusal, WorkspaceTurnResponse, WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import { eventEmitter } from '@/lib/event-emitter';
import { LEADER_WIRE_EVENT } from '@/lib/websocket/leader-inbound-handler';
import { turnServersPort, type TurnServersCrud, type TurnWireRequest } from '../turn-servers-port';
import { enabledDraft } from '../draft';
import { TurnRefusedError } from '../refusal';
import type { TurnServersAnswer } from '../types';
import { OFFICE_TURN, SERVED_LIMITS } from '@/test/turn-servers-fake';

const CID: bigint = 14741090851496596846n;

/** The agent's envelope around a workspace server answer's JSON body, as the server writes it. */
function envelopeOf(cid: bigint, body: string): Record<string, unknown> {
  return { MessageNotification: { cid, peer_cid: 0n, request_id: 'server-side-id', message: new TextEncoder().encode(body) } };
}

/** Servers and Refused hold no bigint, so JSON.stringify writes them as the server does. */
function envelope(cid: bigint, answer: Extract<WorkspaceTurnResponse, { Servers: unknown } | { Refused: unknown }>): Record<string, unknown> {
  return envelopeOf(cid, JSON.stringify({ Response: { WorkspaceTurn: answer } }));
}

/** The agent's Relays answer, written by hand: its tag is a u64, a bare JSON number on the wire. */
const RELAYS_BODY: string = '{"Response":{"WorkspaceTurn":{"Relays":{"tag":7,"grant":null,"reason":"not for this page","refusal":"NoneConfigured"}}}}';

function emitLater(event: string, raw: Record<string, unknown>): void {
  queueMicrotask((): void => { eventEmitter.emit(event, raw); });
}

const sent: { cid: bigint; request: TurnWireRequest }[] = [];
afterEach((): void => { sent.length = 0; });

function port(answer: (request: TurnWireRequest) => Record<string, unknown> | null, timeoutMs: number = 500): TurnServersCrud {
  return turnServersPort(CID, {
    send: async (cid: bigint, request: TurnWireRequest): Promise<void> => {
      sent.push({ cid, request });
      const raw: Record<string, unknown> | null = answer(request);
      if (raw !== null) emitLater('websocket-message', raw);
    },
    timeoutMs,
  });
}

const LIST: WorkspaceTurnServer[] = [OFFICE_TURN];
const ANSWER: TurnServersAnswer = { servers: LIST, limits: { ...SERVED_LIMITS, max_urls: 2 } };
const EMPTY: TurnServersAnswer = { servers: [], limits: { ...SERVED_LIMITS } };

describe('the WorkspaceTurn port', () => {
  it('sends List on its session and resolves with the servers and the limits the answer carries', async () => {
    const listed: TurnServersAnswer = await port(() => envelope(CID, { Servers: ANSWER })).list();
    expect(sent).toEqual([{ cid: CID, request: { WorkspaceTurn: 'List' } }]);
    expect(listed).toEqual(ANSWER);
  });

  it('takes no Servers answer without its limits', async () => {
    const bare: Record<string, unknown> = envelopeOf(CID, JSON.stringify({ Response: { WorkspaceTurn: { Servers: { servers: LIST } } } }));
    await expect(port(() => bare, 150).list()).rejects.toThrow('The workspace server did not answer within 0.15 s.');
  });

  it('sends a switch as an Update with credentials null', async () => {
    await port(() => envelope(CID, { Servers: ANSWER })).update('office', enabledDraft(OFFICE_TURN, false));
    expect(sent[0]?.request).toEqual({ WorkspaceTurn: { Update: { id: 'office', server: enabledDraft(OFFICE_TURN, false) } } });
  });

  it("rejects with the server's refusal kind and reason when it refuses", async () => {
    const reason: string = 'Permission denied: managing TURN servers needs ManageNetwork';
    const failure: unknown = await port(() => envelope(CID, { Refused: { reason, refusal: 'Permission' } })).remove('office').catch((e: unknown): unknown => e);
    expect(failure).toBeInstanceOf(TurnRefusedError);
    expect([(failure as TurnRefusedError).refusal, (failure as TurnRefusedError).message]).toEqual(['Permission', reason]);
    expect(sent[0]?.request).toEqual({ WorkspaceTurn: { Delete: { id: 'office' } } });
  });

  it('carries every refusal kind through as sent', async () => {
    const kinds: WorkspaceTurnRefusal[] = ['Permission', 'Invalid', 'NotFound', 'Limit', 'NoKey', 'Unreadable', 'NotForYourRole', 'NoneConfigured', 'Internal'];
    for (const refusal of kinds) {
      const failure: unknown = await port(() => envelope(CID, { Refused: { reason: `why ${refusal}`, refusal } })).list().catch((e: unknown): unknown => e);
      expect(failure instanceof TurnRefusedError ? [failure.refusal, failure.message] : failure, refusal).toEqual([refusal, `why ${refusal}`]);
    }
  });

  it("ignores another session's answer and an agent's Relays answer, and says when nothing came", async () => {
    const api: TurnServersCrud = port(() => {
      emitLater('websocket-message', envelope(CID + 1n, { Servers: EMPTY }));
      return envelopeOf(CID, RELAYS_BODY);
    }, 150);
    await expect(api.list()).rejects.toThrow('The workspace server did not answer within 0.15 s.');
  });

  it("hears a follower tab's session on the leader's wire", async () => {
    const api: TurnServersCrud = turnServersPort(CID, {
      send: async (): Promise<void> => emitLater(LEADER_WIRE_EVENT, envelope(CID, { Servers: ANSWER })),
      timeoutMs: 500,
    });
    expect(await api.list()).toEqual(ANSWER);
  });

  it('sends the next request only after the last one is answered', async () => {
    const pending: (() => void)[] = [];
    const api: TurnServersCrud = turnServersPort(CID, {
      send: async (cid: bigint, request: TurnWireRequest): Promise<void> => {
        sent.push({ cid, request });
        pending.push((): void => eventEmitter.emit('websocket-message', envelope(CID, { Servers: sent.length === 1 ? EMPTY : ANSWER })));
      },
      timeoutMs: 500,
    });
    const first: Promise<TurnServersAnswer> = api.list();
    const second: Promise<TurnServersAnswer> = api.remove('office');
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    pending.shift()?.();
    expect(await first).toEqual(EMPTY);
    await new Promise<void>((r: () => void): void => { setTimeout(r, 0); });
    expect(sent).toHaveLength(2);
    pending.shift()?.();
    expect(await second).toEqual(ANSWER);
  });
});

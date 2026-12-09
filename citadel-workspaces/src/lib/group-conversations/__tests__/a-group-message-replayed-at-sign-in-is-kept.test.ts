/**
 * A group message the server replays at sign-in reaches the conversation.
 *
 * The order, as a sign-in runs it: ConnectSuccess registers this tab for the session (the
 * instance's cid is set), the server's replay arrives and the router releases it to this tab, and
 * only then does handleAuthSuccess record the connection's cid -- after a storage write and the
 * session list round trip. The service asked "who am I?" of the connection on arrival, got
 * nobody, and dropped the message; a peer group has no history to fetch it back from.
 *
 * Doubles, as in the-chat-service-skips-the-hosts-topics: the roster, the tab's stored selection
 * and the connection -- the connection's cid being the thing the sign-in has not yet written. The
 * instance manager, the event pipeline, the gate and the codec are the real ones.
 */
import { describe, it, expect, vi } from 'vitest';

const SELF: bigint = 211n;
const connection: { info: { cid: bigint } | null } = { info: null };

vi.mock('@/lib/p2p-registration-service', () => ({
  p2pRegistrationService: { getPeers: (): unknown => ({ registeredPeers: [], allPeers: [] }) },
}));
vi.mock('@/lib/tab-context', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, getSelectedUser: async (): Promise<unknown> => ({ selectedUsername: 'bob' }) };
});
vi.mock('@/lib/connection', async (importOriginal: () => Promise<typeof import('@/lib/connection')>) => {
  const actual: typeof import('@/lib/connection') = await importOriginal();
  const { doubleOf } = await import('@/test/singleton-double');
  return { ...actual, connectionManager: doubleOf(actual.connectionManager, { getConnectionInfo: ((): { cid: bigint } | null => connection.info) as never }) };
});

const { eventEmitter } = await import('@/lib/event-emitter');
const { instanceManager } = await import('@/lib/multi-instance/instance-manager');
const { encodeGroupMessage } = await import('../group-message-codec');
const { startGroupResponseService } = await import('../group-response-service');
startGroupResponseService();

function replayed(n: number): Record<string, unknown> {
  const groupId: string = '7:5';
  const body: Uint8Array = encodeGroupMessage({ group_id: groupId, message_id: `m-${n}`, sender_cid: 7n, content: `while away ${n}`, timestamp: n });
  return { GroupMessageNotification: { cid: SELF, peer_cid: 7n, message: body, group_key: { cid: 7n, mgid: 5n }, request_id: null } };
}

describe('a group message replayed at sign-in', () => {
  it('waits for the sign-in to settle, then reaches the conversation in order', async () => {
    const heard: string[] = [];
    const off: () => void = eventEmitter.on('group:message-received', (p: { messageId?: string; message?: { id?: string } }): void => {
      heard.push(String(p.messageId ?? p.message?.id));
    });

    instanceManager.setCid(SELF); // ConnectSuccess: the router hands this session to this tab
    eventEmitter.emit('websocket-message', replayed(1));
    eventEmitter.emit('websocket-message', replayed(2));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(heard).toEqual([]); // not delivered to nobody...

    connection.info = { cid: SELF }; // handleAuthSuccess
    await vi.waitFor(() => expect(heard).toHaveLength(2), { timeout: 3000 });
    off();
    expect(heard).toEqual(['m-1', 'm-2']); // ...and not lost
  });
});

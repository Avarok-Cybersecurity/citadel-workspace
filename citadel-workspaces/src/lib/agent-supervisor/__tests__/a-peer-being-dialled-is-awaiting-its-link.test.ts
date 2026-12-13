/**
 * Which supervisor reports mean "the link to this peer is down and the agent dials it": a dial
 * under way (Healing) or one waiting its backoff (Degraded, nothing retrying). A relayed peer's
 * direct-route retry is a connected peer, and Healed is the link back.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { awaitsLink, clearLinkWaits, readLinkWait, recordLinkWait } from '../link-wait';

function notice(fields: Record<string, unknown>): Record<string, unknown> {
  return { SupervisorNotification: { cid: 1n, peer_cid: 2n, request_id: null, ...fields } };
}

afterEach(() => { clearLinkWaits(); });

describe('a peer link the agent is dialling', () => {
  it('reads a dial and a failed dial as waiting, and a relayed or healed peer as not', () => {
    expect(readLinkWait(notice({ state: 'Healing' }))?.waiting).toBe(true);
    expect(readLinkWait(notice({ state: 'Degraded' }))?.waiting).toBe(true);
    expect(readLinkWait(notice({ state: 'Degraded', retrying: 'DirectRoute', attempt: 2 }))?.waiting).toBe(false);
    expect(readLinkWait(notice({ state: 'Healed' }))?.waiting).toBe(false);
  });

  it('ignores the account\'s own server link and anything else', () => {
    expect(readLinkWait(notice({ state: 'Healing', peer_cid: undefined }))).toBeNull();
    expect(readLinkWait({ PeerPathChangedNotification: { cid: 1n } })).toBeNull();
  });

  it('records a wait until the link is back, per session and peer', () => {
    expect(recordLinkWait({ cid: 1n, peerCid: 2n, waiting: true })).toBe(true);
    expect(awaitsLink(1n, 2n)).toBe(true);
    expect(awaitsLink(1n, 3n)).toBe(false);
    expect(awaitsLink(9n, 2n)).toBe(false);
    expect(recordLinkWait({ cid: 1n, peerCid: 2n, waiting: true })).toBe(false);
    expect(recordLinkWait({ cid: 1n, peerCid: 2n, waiting: false })).toBe(true);
    expect(awaitsLink(1n, 2n)).toBe(false);
  });

  it('reaches readers through the supervisor status listener and is forgotten with the socket', async () => {
    const status: typeof import('../status') = await import('../status');
    const handlers: Map<string, ((p: unknown) => void)[]> = new Map<string, ((p: unknown) => void)[]>();
    const seen: string[] = [];
    const bus: { on: (e: string, h: (p: unknown) => void) => void; emit: (e: string, p?: unknown) => void } = {
      on: (e: string, h: (p: unknown) => void): void => { handlers.set(e, [...(handlers.get(e) ?? []), h]); },
      emit: (e: string, p?: unknown): void => { seen.push(e); (handlers.get(e) ?? []).forEach((h) => h(p)); },
    };
    status.installSupervisorStatus({ bus, isLeader: (): boolean => true, wireEvent: 'wire' });
    bus.emit('websocket-message', notice({ state: 'Degraded' }));
    expect(awaitsLink(1n, 2n)).toBe(true);
    expect(seen).toContain(status.SUPERVISOR_STATUS_EVENT);
    bus.emit('websocket-disconnected', { reason: 'closed' });
    expect(awaitsLink(1n, 2n)).toBe(false);
  });
});

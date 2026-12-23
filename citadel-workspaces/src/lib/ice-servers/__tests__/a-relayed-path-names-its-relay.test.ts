/**
 * A TURN path says which relay carries it, as the agent reported it: "Relayed via Avarok relay 1
 * (US East)", "Relayed via Cloudflare TURN", or that both peers relay. Never a host or an address,
 * and never Cloudflare when the agent named another relay (the copy that used to be hard-coded).
 */
import { describe, expect, it } from 'vitest';
import { chatPathLabel, CHAT_PATH_COPY } from '@/lib/ice-servers/chat-path-copy';
import { parsePeerPathReport } from '@/lib/ice-servers/path';
import { CONNECTION_PATH_COPY } from '@/lib/ice-servers/path-copy';
import { routeCopy, routeDetail } from '@/lib/ice-servers/route-copy';
import { parseIceServersAnswer } from '@/lib/ice-servers/parse';
import type { IceServersAnswer, PeerPathReport } from '@/types/ice-servers';
import type { IceServer } from 'citadel-workspace-client-ts';

const ours: PeerPathReport = { path: 'turn', upgrading: false, relay: { label: 'Avarok relay 1', region: 'US East' } };
const cloudflare: PeerPathReport = { path: 'turn', upgrading: false, relay: { label: 'Cloudflare TURN', region: null } };

describe('what a relayed path is called', () => {
  it('names our relay and its region', () => {
    expect(routeCopy(ours)).toBe('Relayed via Avarok relay 1 (US East)');
    expect(routeCopy(ours)).not.toContain('Cloudflare');
  });

  it("names Cloudflare's relay only when it is the one", () => {
    expect(routeCopy(cloudflare)).toBe('Relayed via Cloudflare TURN');
  });

  it('says both relays when each peer relays through its own', () => {
    expect(routeCopy({ ...ours, relayed_both: true })).toBe('Relayed through both relays');
    expect(routeCopy({ ...ours, relayed_both: false })).toBe('Relayed via Avarok relay 1 (US East)');
  });

  it('falls back to the path when the agent named no relay, and leaves other paths alone', () => {
    expect(routeCopy({ path: 'turn', upgrading: false })).toBe(CONNECTION_PATH_COPY.turn);
    expect(CONNECTION_PATH_COPY.turn).not.toContain('Cloudflare');
    expect(routeCopy({ path: 'server_relay', upgrading: false, relay: ours.relay })).toBe(CONNECTION_PATH_COPY.server_relay);
    expect(routeCopy({ path: 'direct', upgrading: false })).toBe(CONNECTION_PATH_COPY.direct);
  });

  it('adds the round trip where a tooltip has room', () => {
    expect(routeDetail({ ...ours, rtt_ms: 48 })).toBe('Relayed via Avarok relay 1 (US East) · 48 ms round trip');
    expect(routeDetail(ours)).toBe(routeCopy(ours));
  });
});

describe("the chat header's tooltip", () => {
  it('names the relay and round trip on a settled TURN path, and the round trip alone on a direct one', () => {
    expect(chatPathLabel({ ...ours, rtt_ms: 31 }, null)).toEqual({ text: CHAT_PATH_COPY.relayed, tooltip: 'Relayed via Avarok relay 1 (US East) · 31 ms round trip', kind: 'relayed' });
    expect(chatPathLabel({ path: 'direct', upgrading: false, rtt_ms: 12 }, null)?.tooltip).toBe('Direct · 12 ms round trip');
    expect(chatPathLabel({ path: 'direct', upgrading: false }, null)?.tooltip).toBeNull();
  });

  it('still says an upgrade is under way while one is', () => {
    expect(chatPathLabel({ ...ours, upgrading: true }, null)?.tooltip).toBe(CHAT_PATH_COPY.upgrading);
  });
});

describe('reading the report off the wire', () => {
  const wire: PeerPathReport = { path: 'turn', upgrading: false, relayed_both: true, relay: { label: 'Avarok relay 2', region: 'US East' }, rtt_ms: 40 };

  it('keeps the relay, relayed_both and the round trip', () => {
    expect(parsePeerPathReport(wire)).toEqual(wire);
  });

  it('drops what is malformed, and a relay off a TURN path, but keeps the path', () => {
    expect(parsePeerPathReport({ ...wire, relay: { label: 'x'.repeat(65) }, rtt_ms: -1, relayed_both: 'yes' })).toEqual({ path: 'turn', upgrading: false });
    expect(parsePeerPathReport({ ...wire, path: 'direct' })).toEqual({ path: 'direct', upgrading: false, rtt_ms: 40 });
    expect(parsePeerPathReport({ path: 'turn', upgrading: false, relay: { label: 'Avarok relay 2', region: 7 } })).toEqual({ path: 'turn', upgrading: false, relay: { label: 'Avarok relay 2', region: null } });
  });

  it('reads an older agent that sends none of it', () => {
    expect(parsePeerPathReport({ path: 'turn', upgrading: true })).toEqual({ path: 'turn', upgrading: true });
  });

  it("reads a member's relay as its own path, never a TURN relay or the server", () => {
    const report: PeerPathReport | null = parsePeerPathReport({ path: 'peer_relay', upgrading: false, relay: ours.relay });
    expect(report).toEqual({ path: 'peer_relay', upgrading: false });
    expect(chatPathLabel(report, null)?.tooltip).toBe(CONNECTION_PATH_COPY.peer_relay);
  });
});

describe('relay names on the way to the agent', () => {
  it("passes each server's label, region and priority through, and drops a malformed priority", () => {
    const answer: IceServersAnswer | null = parseIceServersAnswer({
      IceServers: {
        ice_servers: [
          { urls: ['turn:turn1.avarok.net:3478?transport=udp'], username: 'u', credential: 'c', label: 'Avarok relay 1', region: 'US East', priority: 0 },
          { urls: ['turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c', label: 'Cloudflare TURN', region: null, priority: 10 },
          { urls: ['turn:old.example:3478'], username: 'u', credential: 'c', priority: 300 },
        ],
        expires_at: 1_800_000_000,
      },
    });
    expect(answer?.kind).toBe('granted');
    const servers: IceServer[] = answer?.kind === 'granted' ? answer.grant.ice_servers : [];
    expect(servers.map((s: IceServer): unknown[] => [s.label, s.region, s.priority])).toEqual([
      ['Avarok relay 1', 'US East', 0],
      ['Cloudflare TURN', undefined, 10],
      [undefined, undefined, undefined],
    ]);
  });
});

/**
 * A reconnect leaves a pair connected with no path (the record is cleared and re-made, and the
 * agent sends no PeerConnectSuccess for a link it kept). The path is asked of the agent once and
 * written into the real connection state. Only the agent's answer is supplied here.
 */
import { describe, expect, it } from 'vitest';
import { P2PConnectionState } from '@/lib/p2p-auto-connect/tracking';
import { recoverRoute, routeOfSelections, type RouteRecoveryIO } from '../recover-route';
import type { PeerPathReport } from '@/types/ice-servers';

const ME: bigint = 11n;
const PEER: bigint = 22n;
type Selection = Awaited<ReturnType<RouteRecoveryIO['selections']>>[number];

function io(core: P2PConnectionState, answer: () => Promise<readonly Selection[]>): RouteRecoveryIO & { asked: number } {
  const counted: RouteRecoveryIO & { asked: number } = {
    asked: 0,
    selections: async (): Promise<readonly Selection[]> => { counted.asked += 1; return answer(); },
    record: (cid: bigint, peer: bigint, route: PeerPathReport): boolean => core.updateConnectionPath(cid, peer, route),
  };
  return counted;
}

/** Connected over a direct path, then dropped and re-marked connected as a reconnect does. */
function reconnected(): P2PConnectionState {
  const core: P2PConnectionState = new P2PConnectionState();
  core.setPeerConnectedLocal(ME, PEER);
  core.setConnectionPath(ME, PEER, { path: 'direct', upgrading: false });
  core.setPeerDisconnected(ME, PEER);
  core.setPeerConnectedLocal(ME, PEER);
  return core;
}

describe('a reconnected pair', () => {
  it('has no path after the reconnect: the defect', () => {
    expect(reconnected().getPeerConnectionInfo(ME, PEER)?.route).toBeNull();
  });

  it('gets the path the agent chose for messaging back', async () => {
    const core: P2PConnectionState = reconnected();
    const agent: RouteRecoveryIO & { asked: number } = io(core, async () => [
      { peer_cid: PEER, traffic_class: 'unreliable', category: 'cloudflare_turn' },
      { peer_cid: PEER, traffic_class: 'reliable', category: 'direct' },
    ]);
    expect(await recoverRoute(agent, ME, PEER)).toBe(true);
    expect(core.getPeerConnectionInfo(ME, PEER)?.route).toEqual({ path: 'direct', upgrading: false });
    expect(core.getPeerConnectionInfo(PEER, ME)?.route).toEqual({ path: 'direct', upgrading: false });
  });

  it('asks once while a question is on its way', async () => {
    const core: P2PConnectionState = reconnected();
    let answer: (value: readonly Selection[]) => void = (): void => {};
    const agent: RouteRecoveryIO & { asked: number } = io(core, () => new Promise((resolve) => { answer = resolve; }));
    const first: Promise<boolean> = recoverRoute(agent, ME, PEER);
    expect(await recoverRoute(agent, ME, PEER)).toBe(false);
    answer([{ peer_cid: PEER, traffic_class: 'reliable', category: 'server_relay' }]);
    expect(await first).toBe(true);
    expect(agent.asked).toBe(1);
    expect(core.getPeerConnectionInfo(ME, PEER)?.route?.path).toBe('server_relay');
  });

  it('control: does not make a dropped pair read as connected', async () => {
    const core: P2PConnectionState = reconnected();
    core.setPeerDisconnected(ME, PEER);
    const agent: RouteRecoveryIO & { asked: number } = io(core, async () => [{ peer_cid: PEER, traffic_class: 'reliable', category: 'direct' }]);
    expect(await recoverRoute(agent, ME, PEER)).toBe(false);
    expect(core.getPeerConnectionInfo(ME, PEER)).toBeNull();
  });

  it('control: an agent with no selection for the peer leaves the path unknown', async () => {
    const core: P2PConnectionState = reconnected();
    expect(await recoverRoute(io(core, async () => [{ peer_cid: 99n, traffic_class: 'reliable', category: 'direct' }]), ME, PEER)).toBe(false);
    expect(core.getPeerConnectionInfo(ME, PEER)?.route).toBeNull();
  });

  it.each([
    ['direct', 'direct'], ['server_relay', 'server_relay'], ['volunteer', 'peer_relay'], ['owned_relay', 'turn'], ['cloudflare_turn', 'turn'],
  ] as const)('reads a %s selection as a %s path', (category: Selection['category'], path: PeerPathReport['path']) => {
    expect(routeOfSelections([{ peer_cid: PEER, traffic_class: 'reliable', category }], PEER)).toEqual({ path, upgrading: false });
  });
});

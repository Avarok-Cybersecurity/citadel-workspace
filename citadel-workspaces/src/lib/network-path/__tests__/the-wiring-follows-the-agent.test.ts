/**
 * The wiring against the real request flow (requestResponse, the event emitter, the store). The one
 * stand-in is the sender: the socket to the agent, which a unit test has no agent behind. It
 * records each request and the test answers as the agent would, on the same 'websocket-message'
 * channel the websocket service emits on.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { sampleSelection, sampleSelections, sampleTopology, SAMPLE_CIDS, SPEC } from '@/test/network-topology-sample';
import { coordinateKey } from '../model';
import { networkPathStore } from '../session-network';
import { networkPathAgent, routeChoiceAgent } from '../wiring';

const ME: bigint = SAMPLE_CIDS.me;
let sent: Record<string, Record<string, unknown>>[] = [];
const answer = (message: Record<string, unknown>): void => { eventEmitter.emit('websocket-message', message); };
const lastId = (): string => String(Object.values(sent[sent.length - 1])[0].request_id);
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  sent = [];
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => { sent.push(request as Record<string, Record<string, unknown>>); });
});
afterEach(() => { networkPathStore.forget(ME); });

describe('following a session', () => {
  it('asks for the snapshot and every selection, then takes this session\'s notifications until unfollowed', async () => {
    const stop: () => void = networkPathAgent.follow(ME);
    expect(Object.keys(sent[0])).toEqual(['GetNetworkTopology']);
    expect(sent[0].GetNetworkTopology.cid).toBe(ME);
    answer({ GetNetworkTopologySuccess: { cid: ME, topology: sampleTopology(3n, 100), selections: sampleSelections(), request_id: lastId() } });
    await flush();
    const sam: string = coordinateKey(SPEC.sam.p);
    expect(networkPathStore.get(ME).graph?.seq).toBe(3n);
    expect(networkPathStore.get(ME).choices.get(sam)?.get('media')?.category).toBe('owned_relay');

    answer({ PathSelectionNotification: { cid: 9n, selection: sampleSelection('sam', 'unreliable', 'direct', [], true), request_id: null } });
    expect(networkPathStore.get(ME).choices.get(sam)?.get('media')?.category).toBe('owned_relay');
    answer({ PathSelectionNotification: { cid: ME, selection: sampleSelection('sam', 'unreliable', 'direct', [], true), request_id: null } });
    expect(networkPathStore.get(ME).choices.get(sam)?.get('media')).toMatchObject({ category: 'direct', pinned: true });
    answer({ NetworkTopologyNotification: { cid: ME, topology: sampleTopology(4n, 200), request_id: null } });
    expect(networkPathStore.get(ME).graph?.seq).toBe(4n);

    stop();
    answer({ NetworkTopologyNotification: { cid: ME, topology: sampleTopology(5n, 300), request_id: null } });
    expect(networkPathStore.get(ME).graph?.seq).toBe(4n);
  });

  it('leaves the map empty when the agent refuses', async () => {
    const stop: () => void = networkPathAgent.follow(ME);
    answer({ GetNetworkTopologyFailure: { cid: ME, message: 'not wired yet', request_id: lastId() } });
    await flush();
    expect(networkPathStore.get(ME).graph).toBeNull();
    stop();
  });
});

describe('following the choices alone', () => {
  it('asks once, without starting the map, and takes each change of a choice until unfollowed', async () => {
    const stop: () => void = routeChoiceAgent.followChoices(ME);
    expect(sent[0]).toEqual({ GetNetworkTopology: { request_id: lastId(), cid: ME, once: true } });
    answer({ GetNetworkTopologySuccess: { cid: ME, topology: sampleTopology(3n, 100), selections: [sampleSelection('sam', 'reliable', 'direct', [], true)], request_id: lastId() } });
    await flush();
    const pinned = (): boolean | undefined => networkPathStore.selection(ME, SAMPLE_CIDS.sam, 'messaging')?.pinned;
    expect(pinned()).toBe(true);
    expect(networkPathStore.get(ME).graph).toBeNull();
    answer({ PathSelectionNotification: { cid: 9n, selection: sampleSelection('sam', 'reliable', 'direct', [], false), request_id: null } });
    expect(pinned()).toBe(true);
    answer({ PathSelectionNotification: { cid: ME, selection: sampleSelection('sam', 'reliable', 'direct', [], false), request_id: null } });
    expect(pinned()).toBe(false);
    stop();
    answer({ PathSelectionNotification: { cid: ME, selection: sampleSelection('sam', 'reliable', 'direct', [], true), request_id: null } });
    expect(pinned()).toBe(false);
    expect(networkPathStore.selection(ME, SAMPLE_CIDS.alex, 'messaging')).toBeNull();
  });
});

describe('pinning', () => {
  it('sends PinPath with the wire class and kind, and resolves on its success', async () => {
    const done: Promise<void> = networkPathAgent.send(ME, { kind: 'pin', peerCid: SAMPLE_CIDS.sam, cls: 'media', category: 'owned_relay' });
    await flush();
    expect(sent[0]).toEqual({ PinPath: { request_id: lastId(), cid: ME, peer_cid: SAMPLE_CIDS.sam, traffic_class: 'unreliable', path: 'owned_relay' } });
    answer({ PinPathSuccess: { cid: ME, peer_cid: SAMPLE_CIDS.sam, traffic_class: 'unreliable', path: 'owned_relay', request_id: lastId() } });
    await expect(done).resolves.toBeUndefined();
  });

  it('sends UnpinPath, and rejects with the agent\'s reason when refused', async () => {
    const done: Promise<void> = networkPathAgent.send(ME, { kind: 'unpin', peerCid: SAMPLE_CIDS.sam, cls: 'messaging' });
    await flush();
    expect(sent[0]).toEqual({ UnpinPath: { request_id: lastId(), cid: ME, peer_cid: SAMPLE_CIDS.sam, traffic_class: 'reliable' } });
    answer({ UnpinPathFailure: { cid: ME, message: 'no such peer', request_id: lastId() } });
    await expect(done).rejects.toThrow(/no such peer/);
  });
});

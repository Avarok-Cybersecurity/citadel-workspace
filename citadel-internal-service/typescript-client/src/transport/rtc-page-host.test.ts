/**
 * The WebRTC page host against a real MessageChannel (the worker's end is the test) and
 * scripted peer connections. Why fakes for RTCPeerConnection: node has none. Everything else,
 * including the ArrayBuffer transfer across the port, is the production code; the real
 * browser objects are exercised end to end by citadel-internal-service-wasm-agent/e2e.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './test-until.js';
import { bridge, create, FakeChannel } from './rtc-page-host-fakes.js';
import type { WorkerToPage } from './rtc-page-types.js';

/**
 * Asks for an offer behind the request under test, and takes its reply away. Messages arrive in
 * order, so that request has been handled by then, and was not answered.
 */
async function askedAfter(send: (m: WorkerToPage) => void, fromHost: Record<string, unknown>[], peer: number): Promise<void> {
    send({ op: 'offer', id: 99, peer });
    await until('the reply to the later request', () => fromHost.some((m) => m.id === 99));
    assert.deepEqual(fromHost.map((m) => m.id), [99], 'nothing is answered before the channel opens');
    fromHost.length = 0;
}

describe('WebRTC page host', () => {
    it('makes an initiator its connection and reliable channel, and answers the offer with its candidates', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(1, 'initiator'));
        send({ op: 'offer', id: 7, peer: 1 });
        await until('the reply to the offer', () => fromHost.length > 0);
        assert.deepEqual(peers[0].config, { iceServers: [{ urls: ['stun:127.0.0.1:25530'] }], iceTransportPolicy: 'all' });
        assert.deepEqual(peers[0].channels.map((c) => [c.label, c.init]), [['citadel', { ordered: true }]]);
        assert.deepEqual(fromHost, [{ kind: 'reply', id: 7, error: null, failure: null, description: {
            sdp: 'offer-sdp',
            ice_candidates: [{ candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host', sdp_mid: '0', sdp_mline_index: 0 }],
        }, route: null }]);
    });

    it('starts ICE again when a connection that is up is asked for another offer', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(1, 'initiator'));
        send({ op: 'offer', id: 1, peer: 1 });
        send({ op: 'answer', id: 2, peer: 1, answer: { sdp: 'a', ice_candidates: [] } });
        await until('the connection', () => fromHost.length === 2);
        send({ op: 'offer', id: 3, peer: 1 });
        await until('the second offer', () => fromHost.length === 3);
        const offers = fromHost.filter((m) => m.id !== 2).map((m) => (m.description as { sdp: string }).sdp);
        assert.deepEqual(offers, ['offer-sdp', 'restart-sdp']);
        assert.equal(peers.length, 1, 'on the same connection');
        assert.equal(peers[0].channels.length, 1, 'with the channel it had');
    });

    it('fails an offer whose browser finds no candidate by its deadline, naming the failure', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(1, 'initiator', false, false, 30));
        await until('the connection', () => peers.length > 0);
        peers[0].silent = true;
        send({ op: 'offer', id: 7, peer: 1 });
        await until('the reply to the offer', () => fromHost.length > 0);
        assert.deepEqual(fromHost, [{ kind: 'reply', id: 7, error: 'no ICE candidate was gathered within 30 ms',
            failure: { no_ice_candidates: { deadline_ms: 30 } }, description: null, route: null }]);
    });

    it('accepts an offer as the responder, adding its candidates in the browser shape', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(2, 'responder'));
        send({ op: 'accept', id: 1, peer: 2, offer: { sdp: 'remote-offer', ice_candidates: [{ candidate: 'c', sdp_mid: '0', sdp_mline_index: 0 }] } });
        await until('the answer', () => fromHost.length > 0);
        assert.deepEqual(peers[0].calls, ['remote offer remote-offer', 'local answer']);
        assert.deepEqual(peers[0].added, [{ candidate: 'c', sdpMid: '0', sdpMLineIndex: 0 }]);
        assert.equal((fromHost[0].description as { sdp: string }).sdp, 'answer-sdp');
        assert.equal(peers[0].channels.length, 0, 'a responder makes no reliable channel of its own');
    });

    it('applies an answer whose one candidate the browser refuses, adding every other', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(2, 'initiator'));
        await until('the connection', () => peers.length > 0);
        const [good, bad, also] = ['candidate:1 1 udp 9 10.0.0.1 5000 typ host', 'candidate:2 1 tcp 9 10.0.0.1 0 typ host', 'candidate:3 1 udp 9 10.0.0.2 5001 typ srflx'];
        peers[0].refuse.add(bad);
        send({ op: 'answer', id: 8, peer: 2, answer: { sdp: 'a', ice_candidates: [good, bad, also].map((candidate) => ({ candidate, sdp_mid: '0', sdp_mline_index: 0 })) } });
        await until('the reply to the answer', () => fromHost.length > 0);
        assert.equal(fromHost[0].error, null, 'one refused candidate does not abandon the answer');
        assert.deepEqual(peers[0].added.map((c) => (c as { candidate: string }).candidate), [good, also]);
    });

    it('pre-negotiates the unordered channel when asked, with the id the SDK uses', async () => {
        const { peers, send } = bridge();
        send(create(3, 'initiator', true));
        await until('the connection', () => peers.length > 0);
        assert.deepEqual(peers[0].channels[1].init, { ordered: false, maxRetransmits: 0, negotiated: true, id: 101 });
    });

    it('answers open only once the channel opens, and carries bytes both ways by transfer', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(4, 'initiator'));
        send({ op: 'open', id: 2, peer: 4, channel: 'reliable' });
        await askedAfter(send, fromHost, 4);
        const dc = peers[0].channels[0];
        dc.open();
        await until('the reply to the open', () => fromHost.length > 0);
        assert.deepEqual(fromHost, [{ kind: 'reply', id: 2, error: null, failure: null, description: null, route: null }]);
        assert.equal(dc.binaryType, 'arraybuffer');

        const out = new Uint8Array([1, 2, 3]).buffer;
        send({ op: 'send', peer: 4, channel: 'reliable', data: out }, [out]);
        const inbound = new Uint8Array([9, 8]).buffer;
        dc.fire('message', { data: inbound });
        await until('bytes both ways', () => dc.sent.length > 0 && fromHost.length > 1);
        assert.deepEqual(dc.sent, [new Uint8Array([1, 2, 3])]);
        assert.equal(inbound.byteLength, 0, 'the page transferred the buffer rather than copying it');
        const message: unknown = fromHost[1];
        const { kind, peer, channel, data } = message as { kind: string; peer: number; channel: string; data: ArrayBuffer };
        assert.deepEqual([kind, peer, channel], ['message', 4, 'reliable']);
        assert.deepEqual(new Uint8Array(data), new Uint8Array([9, 8]));

        dc.fire('close');
        await until('the close', () => fromHost.length > 2);
        assert.deepEqual(fromHost[2], { kind: 'closed', peer: 4, channel: 'reliable' });
    });

    it("waits for the initiator's channel to be announced before a responder's open resolves", async () => {
        const { peers, fromHost, send } = bridge();
        send(create(5, 'responder'));
        send({ op: 'open', id: 3, peer: 5, channel: 'reliable' });
        await askedAfter(send, fromHost, 5);
        const remote = new FakeChannel('citadel', {});
        peers[0].fire('datachannel', { channel: remote });
        remote.open();
        await until('the reply to the open', () => fromHost.length > 0);
        assert.deepEqual(fromHost, [{ kind: 'reply', id: 3, error: null, failure: null, description: null, route: null }]);
    });

    it('fails an open when ICE finds no path', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(6, 'initiator'));
        send({ op: 'open', id: 4, peer: 6, channel: 'reliable' });
        await askedAfter(send, fromHost, 6);
        peers[0].connectionState = 'failed';
        peers[0].fire('connectionstatechange');
        await until('the refusal', () => fromHost.length > 0);
        assert.equal(fromHost[0].id, 4);
        assert.match(String(fromHost[0].error), /ICE found no path/);
    });

    it('reports its relay beside its route only to a worker that asks, as an older one refuses the field', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(8, 'initiator'));
        await until('the connection', () => peers.length > 0);
        peers[0].stats = [
            { id: 'T', type: 'transport', selectedCandidatePairId: 'P' },
            { id: 'P', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R' },
            { id: 'L', type: 'local-candidate', candidateType: 'relay', relayProtocol: 'tls', url: 'turns:r.example:443' },
            { id: 'R', type: 'remote-candidate', candidateType: 'host' },
        ];
        send({ op: 'route', id: 1, peer: 8 });
        send({ op: 'route', id: 2, peer: 8, with_relay: true });
        await until('both replies', () => fromHost.length > 1);
        const plain = { kind: 'reply', id: 1, error: null, failure: null, description: null, route: 'relayed' };
        assert.deepEqual(fromHost, [plain, { ...plain, id: 2, relay: { url: 'turns:r.example:443', transport: 'tls' } }]);
    });

    it('answers every request on a page without RTCPeerConnection with why', async () => {
        const { fromHost, send } = bridge(true);
        send(create(7, 'initiator'));
        send({ op: 'offer', id: 5, peer: 7 });
        await until('the refusal', () => fromHost.length > 0);
        assert.equal(fromHost[0].id, 5);
        assert.match(String(fromHost[0].error), /RTCPeerConnection is not defined/);
    });

    it('answers a request for a connection it never made with an error, and closes on request', async () => {
        const { peers, fromHost, send } = bridge();
        send({ op: 'offer', id: 6, peer: 99 });
        send(create(8, 'initiator'));
        send({ op: 'close', peer: 8 });
        await until('the refusal and the close', () => fromHost.length > 0 && peers[0]?.calls.length > 0);
        assert.match(String(fromHost[0].error), /no peer connection 99/);
        assert.deepEqual(peers[0].calls, ['close']);
    });

    it('lets a relay-only peer gather relayed candidates alone', async () => {
        const { peers, send } = bridge();
        send(create(9, 'initiator', false, true));
        await until('the peer connection', () => peers.length > 0);
        assert.equal(peers[0].config.iceTransportPolicy, 'relay');
    });

    it('tells the worker of each datagram once the browser holds few', async () => {
        const { peers, fromHost, send } = bridge();
        // Messages are handled in order, so the refusal of an offer to no peer, asked after
        // them, says everything before it was handled: what has not happened by then will not.
        let probe = 100;
        const settled = async (): Promise<void> => {
            const id = ++probe;
            send({ op: 'offer', id, peer: 99 });
            await until(`the refusal ${id}`, () => fromHost.some((m) => m.id === id));
        };
        send(create(1, 'initiator', true));
        await until('the peer connection', () => peers[0]?.channels[1] !== undefined);
        const dc = peers[0].channels[1];
        const datagram = (): WorkerToPage => ({ op: 'send', peer: 1, channel: 'unreliable', data: new ArrayBuffer(8) });
        const sent = () => fromHost.filter((m) => m.kind === 'sent').length;
        send(datagram());
        await until('the first datagram', () => sent() === 1);
        dc.bufferedAmount = 5000;
        send(datagram());
        send(datagram());
        await settled();
        assert.equal(sent(), 1);
        dc.fire('bufferedamountlow');
        await until('the two held datagrams', () => sent() === 3);
        dc.send = () => { throw new Error('closed'); };
        dc.bufferedAmount = 0;
        send(datagram());
        await until('a refused one let go of too', () => sent() === 4);
    });

    it('tells a worker that takes it the round trip while datagrams are sent, once a second at most', async () => {
        const { peers, fromHost, send } = bridge();
        send(create(1, 'initiator', true));
        send({ ...create(2, 'initiator', true), round_trips: true } as WorkerToPage);
        await until('both connections', () => peers.length > 1);
        for (const peer of peers) {
            peer.stats = [
                { id: 'T', type: 'transport', selectedCandidatePairId: 'P' },
                { id: 'P', type: 'candidate-pair', currentRoundTripTime: 0.0416 },
            ];
        }
        for (const peer of [1, 1, 2, 2, 2]) send({ op: 'send', peer, channel: 'unreliable', data: new ArrayBuffer(8) });
        await until('the datagrams', () => fromHost.filter((m) => m.kind === 'sent').length === 5);
        await until('a round trip', () => fromHost.some((m) => m.kind === 'round_trip'));
        assert.deepEqual(fromHost.filter((m) => m.kind === 'round_trip'), [{ kind: 'round_trip', peer: 2, millis: 42 }]);
    });
});

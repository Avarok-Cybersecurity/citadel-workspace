/** What the WebRTC page host reads off a peer connection: its candidates, and the route it took. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addCandidates, candidateKind, gatherCandidates, selectedRoute } from './rtc-page-util.js';
import type { PeerConnectionLike } from './rtc-page-types.js';

const gathering = () => {
    const target = new EventTarget();
    const found = (candidate: string) => target.dispatchEvent(Object.assign(new Event('icecandidate'), {
        candidate: { candidate, sdpMid: '0', sdpMLineIndex: 0 },
    }));
    return { pc: target as unknown as PeerConnectionLike, found };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('gatherCandidates', () => {
    it('does not wait for a relay that never answers once it has a candidate', async () => {
        const { pc, found } = gathering();
        const gathered = gatherCandidates(pc, 20);
        found('host');
        assert.deepEqual((await gathered).map((c) => c.candidate), ['host']);
    });

    it('waits past its patience for the first candidate', async () => {
        const { pc, found } = gathering();
        const gathered = gatherCandidates(pc, 10);
        await wait(40);
        found('relay');
        assert.deepEqual((await gathered).map((c) => c.candidate), ['relay']);
    });
});

/** Statistics as Chromium and WebKit report them, or (`firefox`) without the transport's pair. */
const connected = (local: string, remote: string, firefox = false) => {
    const pair = { id: 'p', type: 'candidate-pair', state: 'succeeded', localCandidateId: 'l', remoteCandidateId: 'r' };
    const stats = [
        { ...pair, id: 'old', localCandidateId: 'none' },
        firefox ? { ...pair, selected: true } : pair,
        { id: 'l', type: 'local-candidate', candidateType: local },
        { id: 'r', type: 'remote-candidate', candidateType: remote },
        ...(firefox ? [] : [{ id: 't', type: 'transport', selectedCandidatePairId: 'p' }]),
    ];
    return { getStats: async () => new Map(stats.map((s) => [s.id, s])) } as unknown as PeerConnectionLike;
};

describe('selectedRoute', () => {
    it('names a relay at either end, at both, or at neither', async () => {
        for (const firefox of [false, true]) {
            assert.equal(await selectedRoute(connected('host', 'srflx', firefox)), 'direct');
            assert.equal(await selectedRoute(connected('relay', 'host', firefox)), 'relayed');
            assert.equal(await selectedRoute(connected('prflx', 'relay', firefox)), 'relayed');
            assert.equal(await selectedRoute(connected('relay', 'relay', firefox)), 'relayed_both');
        }
    });

    it('fails rather than guess when no pair is selected', async () => {
        const none = { getStats: async () => new Map() } as unknown as PeerConnectionLike;
        await assert.rejects(selectedRoute(none), /no selected candidate pair/);
    });
});

describe('addCandidates', () => {
    const wire = (candidate: string) => ({ candidate, sdp_mid: '0', sdp_mline_index: 0 });
    const refusing = (refused: string, added: string[]) => ({
        addIceCandidate: async ({ candidate }: { candidate: string }) => {
            if (candidate === refused) throw new DOMException('The port number is invalid', 'OperationError');
            added.push(candidate);
        },
    }) as unknown as PeerConnectionLike;

    it('adds every candidate but the refused one, and names what was refused but not where', async () => {
        const added: string[] = [];
        const bad = 'candidate:2 1 TCP 9 203.0.113.7 0 typ host tcptype active';
        const refused = await addCandidates(refusing(bad, added), [wire('candidate:1 1 udp 9 10.0.0.1 5000 typ host'), wire(bad), wire('candidate:3 1 udp 9 10.0.0.2 5001 typ relay')]);
        assert.deepEqual(added, ['candidate:1 1 udp 9 10.0.0.1 5000 typ host', 'candidate:3 1 udp 9 10.0.0.2 5001 typ relay']);
        assert.deepEqual(refused, ['tcp host (OperationError)']);
        assert.doesNotMatch(refused.join(), /203\.0\.113\.7/);
    });

    it('describes a candidate it cannot read without echoing any of it', () => {
        assert.equal(candidateKind('a=candidate:1 1 udp 9 10.0.0.1 5000 typ srflx raddr 10.0.0.9 rport 1'), 'udp srflx');
        assert.equal(candidateKind('candidate:1 1 10.0.0.1 9 5000 typ 10.0.0.1'), 'other other');
        assert.equal(candidateKind(''), 'other other');
    });
});

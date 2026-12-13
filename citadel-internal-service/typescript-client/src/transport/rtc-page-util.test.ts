/** What the WebRTC page host reads off a peer connection: its candidates, and the route it took. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gatherCandidates, selectedRoute } from './rtc-page-util.js';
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

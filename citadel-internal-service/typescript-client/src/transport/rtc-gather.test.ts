/** When the WebRTC page host stops gathering ICE candidates. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { candidatesOf, gatherCandidates, NoIceCandidatesError, OPENING } from './rtc-gather.js';
import type { PeerConnectionLike } from './rtc-page-types.js';

const gathering = () => {
    const target = new EventTarget();
    const found = (candidate: string) => target.dispatchEvent(Object.assign(new Event('icecandidate'), {
        candidate: { candidate, sdpMid: '0', sdpMLineIndex: 0 },
    }));
    return { pc: target as unknown as PeerConnectionLike, found };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const names = (gathered: Awaited<ReturnType<typeof gatherCandidates>>) => candidatesOf(gathered).map((c) => c.candidate);

describe('gatherCandidates', () => {
    it('does not wait for a relay that never answers once it has a candidate', async () => {
        const { pc, found } = gathering();
        const gathered = gatherCandidates(pc, { patienceMs: 20, afterRelayMs: 5 }, 1000);
        found('host');
        assert.deepEqual(names(await gathered), ['host']);
    });

    it('waits past its patience for the first candidate', async () => {
        const { pc, found } = gathering();
        const gathered = gatherCandidates(pc, { patienceMs: 10, afterRelayMs: 5 }, 1000);
        await wait(40);
        found('relay');
        assert.deepEqual(names(await gathered), ['relay']);
    });

    it('gives up at its deadline when no candidate ever comes, and says so by name', async () => {
        const { pc } = gathering();
        const started = Date.now();
        const gathered = await gatherCandidates(pc, { patienceMs: 10, afterRelayMs: 5 }, 60);
        assert.ok(Date.now() - started >= 55, 'ended before its deadline');
        assert.deepEqual(gathered, { noneWithinMs: 60 });
        assert.throws(() => candidatesOf(gathered), (err: unknown) =>
            err instanceof NoIceCandidatesError && err.deadlineMs === 60 && /no ICE candidate/.test(err.message));
    });

    it('a candidate found before the deadline is offered, not refused', async () => {
        const { pc, found } = gathering();
        const gathered = gatherCandidates(pc, { patienceMs: 10, afterRelayMs: 5 }, 60);
        await wait(30);
        found('srflx');
        assert.deepEqual(names(await gathered), ['srflx']);
    });

    it('waits for nothing more, when told so, soon after it has a relay', async () => {
        const { pc, found } = gathering();
        const started = Date.now();
        const gathered = gatherCandidates(pc, { patienceMs: 2000, afterRelayMs: 20 }, 3000);
        found('a typ host');
        found('b typ relay');
        found('c typ srflx');
        assert.deepEqual(names(await gathered), ['a typ host', 'b typ relay', 'c typ srflx']);
        assert.ok(Date.now() - started < 1000, 'the browser is still gathering');
    });

    it('a new connection with a relay in hand does not wait out its patience', async () => {
        const { pc, found } = gathering();
        const started = Date.now();
        const gathered = gatherCandidates(pc, OPENING, 10_000);
        found('a typ host');
        found('b typ relay');
        await gathered;
        assert.ok(Date.now() - started < OPENING.patienceMs / 2, 'the browser is still gathering');
    });
});

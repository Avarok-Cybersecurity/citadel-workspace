import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CASES, ENDS } from './cases.mjs';
import { GOAL, HOLDS, LIMITS, judge } from './limits.mjs';

/** A call between installed apps in which both listeners missed `longestMs` of `track`. */
const call = (longestMs, { track = 'audio', change = 'VPN on', back = true, opensMs = 500, connectMs = 1_000 } = {}) => ({
    case: 'vpn-open', a: 'installed', b: 'installed', opensMs, connectMs,
    missed: ['a', 'b'].map((listener) => ({ listener, track, away: [{ change, longestMs, startedMs: 0, back }] })),
});
const limit = LIMITS['installed-installed']['vpn-open']['VPN on'];

test('a call within its limits is in order', () => {
    assert.deepEqual(judge(call(limit.sound)), []);
    assert.deepEqual(judge(call(limit.picture, { track: 'video' })), []);
});

test('sound or picture away longer than allowed is said, for each listener', () => {
    assert.equal(judge(call(limit.sound + 1)).length, 2);
    assert.match(judge(call(limit.picture + 1, { track: 'video' }))[0], /^a misses video .* after VPN on/);
});

test('what never came back is over any limit', () => {
    assert.match(judge(call(1, { back: false }))[0], /did not come back/);
});

test('what a machine missed asleep is not held against its waking', () => {
    const wakes = LIMITS['installed-installed']['sleep-30']['a wakes'];
    const woken = (after) => ({ ...call(0), case: 'sleep-30', missed: [{ listener: 'a', track: 'audio',
        away: [{ change: 'a sleeps', longestMs: 30_000, startedMs: 0, back: false }, { change: 'a wakes', longestMs: 30_000 + after, startedMs: -30_000, back: true }] }] });
    assert.deepEqual(judge(woken(wakes.sound)), []);
    assert.equal(judge(woken(wakes.sound + 1)).length, 1);
});

test('connecting and opening the call have limits of their own', () => {
    assert.match(judge(call(1, { connectMs: 60_000 }))[0], /connecting took/);
    assert.match(judge(call(1, { connectMs: null }))[0], /never had a path/);
    assert.match(judge(call(1, { opensMs: 60_000 }))[0], /call took/);
});

test('a change without a limit is an error, not a pass', () => {
    assert.throws(() => judge(call(1, { change: 'an earthquake' })), /no limit/);
});

test('every change of every case has a limit between every two kinds of end', () => {
    const pairs = ENDS.flatMap((a) => ENDS.map((b) => `${a}-${b}`));
    for (const pair of pairs) for (const [name, { changes }] of Object.entries(CASES)) {
        assert.deepEqual(Object.keys(LIMITS[pair][name] ?? {}).sort(), changes.map((c) => c.name).sort(), `${pair} ${name}`);
    }
});

test('a limit above the goal says why the goal is out of reach', () => {
    for (const [pair, cases] of Object.entries(LIMITS)) for (const [name, changes] of Object.entries(cases)) {
        for (const [change, { sound, picture, why, unjudged }] of Object.entries(changes)) {
            if (unjudged !== undefined) continue;
            const above = sound > GOAL.soundMs || picture > GOAL.pictureMs;
            assert.equal(why !== undefined, above, `${pair} ${name} ${change}`);
        }
    }
});

/** A steady call between installed apps: `lost` of 1000 sound frames, and what a's line carried each way. */
const held = (name, { lost = 0, p95 = 40, peer = 1_000, relay = 0 } = {}) => ({
    case: name, a: 'installed', b: 'installed', opensMs: 500, connectMs: 1_000,
    missed: ['a', 'b'].map((listener) => ({ listener, track: 'audio', away: [], sent: 1_000, lost, delayMs: { p95 } })),
    wire: [{ peer: { out: peer, in: peer }, relay: { out: relay, in: relay } }],
});

test('on a thin or a lossy line an installed call stays direct and keeps its sound', () => {
    for (const [name, { soundLost }] of Object.entries(HOLDS)) {
        assert.ok(CASES[name], name);
        assert.deepEqual(judge(held(name, { lost: soundLost * 1_000, relay: 20 })), []);
        assert.match(judge(held(name, { relay: 200 }))[0], /a relay carried 16.7 %/);
        assert.equal(judge(held(name, { lost: soundLost * 1_000 + 1 })).length, 2);
        assert.match(judge(held(name, { p95: 251 }))[0], /251 ms late/);
        assert.match(judge(held(name, { peer: 0 }))[0], /a relay carried/);
    }
});

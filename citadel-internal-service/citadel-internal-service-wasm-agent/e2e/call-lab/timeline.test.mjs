import assert from 'node:assert/strict';
import { test } from 'node:test';
import { awayAfter, perSecond } from './timeline.mjs';

const every = (from, to, step) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);

test('counts arrivals in each second of the call, empty seconds included', () => {
    assert.deepEqual(perSecond([1_000, 1_999, 2_000, 4_100], 1_000, 5_000), [2, 1, 0, 1]);
});

test('an arrival outside the call is not counted', () => {
    assert.deepEqual(perSecond([999, 1_500, 3_000], 1_000, 3_000), [1, 0]);
});

test('the longest silence after a change is what the listener missed', () => {
    const heard = [...every(0, 10_000, 20), ...every(19_500, 40_000, 20)];
    assert.deepEqual(awayAfter(heard, 10_000, 40_000), { longestMs: 9_520, startedMs: -20, back: true });
});

test('a silence that began before the change is not blamed on it', () => {
    const heard = [...every(0, 5_000, 20), ...every(8_000, 20_000, 20)];
    assert.deepEqual(awayAfter(heard, 10_000, 20_000), { longestMs: 20, startedMs: 0, back: true });
});

test('a silence that never ends lasts to the end and is not back', () => {
    assert.deepEqual(awayAfter(every(0, 10_000, 20), 10_000, 40_000), { longestMs: 30_020, startedMs: -20, back: false });
});

test('nothing heard at all is a silence from the change to the end', () => {
    assert.deepEqual(awayAfter([], 10_000, 40_000), { longestMs: 30_000, startedMs: 0, back: false });
});

test('one stray frame does not end a silence', () => {
    const heard = [...every(0, 10_000, 20), 12_000, ...every(19_980, 40_000, 20)];
    assert.deepEqual(awayAfter(heard, 10_000, 40_000), { longestMs: 10_000, startedMs: -20, back: true });
});

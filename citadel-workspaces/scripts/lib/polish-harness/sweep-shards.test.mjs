import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secondsPerCheck, shardFrom, splitByTime, unitedProblems } from './sweep-shards.mjs';

test('a shard is named as n of m; nothing named is the whole sweep; anything else is refused', () => {
  assert.deepEqual(shardFrom('sweep-2/4'), { index: 2, of: 4 });
  assert.deepEqual(shardFrom(undefined), { index: 1, of: 1 });
  for (const bad of ['sweep-5/4', 'sweep-0/4', 'a/4', 'sweep-1', '2/4']) assert.throws(() => shardFrom(bad), /UI_SWEEP_SHARD/);
});

test('every check lands in exactly one shard, in its order, and the shards take about as long', () => {
  const names = Array.from({ length: 40 }, (_, i) => `check${i}`);
  const seconds = Object.fromEntries(names.map((n, i) => [n, (i * 7) % 23 + 1]));
  const shards = splitByTime(names, seconds, 4);
  assert.deepEqual(shards.flat().sort(), [...names].sort());
  for (const shard of shards) assert.deepEqual(shard, names.filter((n) => shard.includes(n)));
  const load = shards.map((s) => s.reduce((sum, n) => sum + seconds[n], 0));
  assert.ok(Math.max(...load) - Math.min(...load) <= 23, load.join(' '));
  assert.deepEqual(splitByTime([...names].reverse(), seconds, 4).map((s) => s.sort()), shards.map((s) => s.sort()));
});

test('a check nobody has timed yet still runs, as an average one', () => {
  assert.deepEqual(splitByTime(['slow', 'quick', 'new'], { slow: 10, quick: 2 }, 2), [['slow'], ['quick', 'new']]);
  assert.throws(() => splitByTime(['new'], {}, 2), /none/);
});

const all = ['a [x]', 'b [x]', 'c [x]'];
const record = (index, ...ran) => ({ index, of: 2, all, ran: ran.map((label) => ({ label, ms: 1500 })) });

test('shards that ran everything once between them are whole', () => {
  assert.deepEqual(unitedProblems([record(1, 'a [x]'), record(2, 'b [x]', 'c [x]')]), []);
});

test('a check missed, run twice or unknown, and a shard absent or of another sweep, are each named', () => {
  assert.deepEqual(unitedProblems([record(1, 'a [x]'), record(2, 'b [x]')]), ['ran in no shard: c [x]']);
  assert.deepEqual(unitedProblems([record(1, 'a [x]', 'b [x]'), record(2, 'b [x]', 'c [x]')]), ['ran 2 times: b [x]']);
  assert.deepEqual(unitedProblems([record(1, ...all), record(2, 'd [x]')]), ['ran, but is not in the gate: d [x]']);
  assert.deepEqual(unitedProblems([record(1, ...all)]), ['shard 2 of 2 left 0 records']);
  assert.match(unitedProblems([record(1, ...all), { ...record(2), all: ['a [x]'] }]).join(), /do not agree/);
  assert.deepEqual(unitedProblems([]), ['no shard left a record']);
});

test('the times are per check, over all its legs', () => {
  assert.deepEqual(secondsPerCheck([{ ran: [{ label: 'b [1]', ms: 1000 }] }, { ran: [{ label: 'a [1]', ms: 400 }, { label: 'b [2]', ms: 550 }] }], (label) => label.split(' [')[0]), { a: 0.4, b: 1.6 });
});

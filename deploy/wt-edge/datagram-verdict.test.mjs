// node --test deploy/wt-edge/datagram-verdict.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET, COUNT, INTERVAL_MS, SIZES, failures, summarise, table } from './datagram-verdict.mjs';

/** A run of COUNT sends INTERVAL_MS apart; `lose(i)` says which were not echoed. */
const run = (size, lose = () => false, refuse = () => false) =>
  summarise({ size, maxDatagramSize: 1024, readyMs: 80, sends: Array.from({ length: COUNT }, (_, i) => ({ at: i * INTERVAL_MS, refused: refuse(i), echoed: !refuse(i) && !lose(i) })) });
const clean = () => SIZES.map((s) => run(s, s > BUDGET ? () => true : () => false));

test('a clean run at every size passes, even though nothing above the budget came back', () => {
  assert.deepEqual(failures('firefox', 'turn1', clean()), []);
});

test('early loss is counted per 100 ms, and the worst bucket is the one named', () => {
  const s = run(1200, (i) => i >= 30 && i < 33);
  assert.equal(s.earlyMissing, 3);
  assert.equal(s.steadyMissing, 0);
  assert.deepEqual(s.worst, { at: 300, missing: 3, sent: 10 });
  assert.equal(s.buckets.length, 30);
  assert.equal(s.steadySent, COUNT - 300);
});

test('more than 1% lost at the budget fails, and says how', () => {
  const runs = clean().map((s) => (s.size === 1200 ? run(1200, (i) => i % 50 === 0) : s));
  assert.match(failures('firefox', 'turn1', runs).join(), /firefox via turn1: 1200 bytes lost 2\.0% \(8 of 400; early 6\/300, steady 2\/100\)/);
});

test('a page that refuses the budget fails like loss', () => {
  const runs = clean().map((s) => (s.size === 1200 ? run(1200, () => false, () => true) : s));
  assert.match(failures('firefox', 'turn2', runs).join(), /1200 bytes lost 100\.0%/);
});

test('a size not measured, or cut short, fails', () => {
  assert.match(failures('webkit', 'turn1', clean().filter((s) => s.size !== 800)).join(), /800 bytes was not measured/);
  const short = summarise({ size: 200, maxDatagramSize: 1, readyMs: 1, sends: [{ at: 0, refused: false, echoed: true }] });
  assert.match(failures('webkit', 'turn1', [short, ...clean().filter((s) => s.size !== 200)]).join(), /only 1 of 400 sent/);
});

test('the table says whether the budget is carried, and shows a relay that failed to open', () => {
  assert.match(table('firefox', [{ relay: 'turn1', summaries: clean() }]), /firefox carries 1200-byte datagrams/);
  const t = table('firefox', [{ relay: 'turn1', summaries: clean() }, { relay: 'turn2', error: 'WebTransport is not defined' }]);
  assert.match(t, /\| turn2 \| .*FAILED: WebTransport is not defined/);
  assert.match(t, /firefox does NOT carry/);
  assert.match(t, /\| turn1 \| 1250 \| 1024 \| 80 \| 0\/400 .* reported only \|/);
});

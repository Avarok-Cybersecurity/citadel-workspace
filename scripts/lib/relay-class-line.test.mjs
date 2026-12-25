import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineFindings, rustLine } from './relay-class-line.mjs';

const ours = [{ id: 'turn1', priority: 0 }, { id: 'turn2', priority: 0 }];

test('the committed shape passes', () => {
  assert.deepEqual(lineFindings({ line: 10, cloudflare: 10, ours }), []);
});

test('Cloudflare ranked as ours fails', () => {
  const [finding] = lineFindings({ line: 10, cloudflare: 9, ours });
  assert.match(finding, /Cloudflare's TURN ranks 9, below the third-party line 10/);
});

test('Cloudflare without a priority fails', () => {
  assert.equal(lineFindings({ line: 10, cloudflare: undefined, ours }).length, 1);
});

test('one of our relays ranked at the line fails, and an empty inventory fails', () => {
  const [finding] = lineFindings({ line: 10, cloudflare: 10, ours: [...ours, { id: 'turn3', priority: 10 }] });
  assert.match(finding, /our relay turn3 ranks 10/);
  assert.equal(lineFindings({ line: 10, cloudflare: 10, ours: [] }).length, 1);
});

test('the Rust line is read, and a missing one throws', () => {
  assert.equal(rustLine('    pub const THIRD_PARTY_RELAY_PRIORITY: u8 = 10;'), 10);
  assert.throws(() => rustLine('pub const OTHER: u8 = 10;'));
});

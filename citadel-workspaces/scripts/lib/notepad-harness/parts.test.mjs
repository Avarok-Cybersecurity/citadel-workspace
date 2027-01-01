import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, SHARDS, partsFor, shardProblems } from './parts.mjs';

const names = (parts) => parts.map((p) => p.name);

test('the shards together are every part, each once, in the looks it has in the whole', () => {
  const all = Object.keys(SHARDS).flatMap((shard) => partsFor({ shard }));
  assert.deepEqual(names(all).sort(), names(PARTS).sort());
  for (const part of all) assert.equal(part, PARTS.find((p) => p.name === part.name));
  assert.deepEqual(partsFor({}), PARTS);
});

test('a part left out, listed twice, or gone is named', () => {
  assert.deepEqual(shardProblems(['a', 'b'], { x: ['a'], y: ['b'] }), []);
  assert.match(shardProblems(['a', 'b'], { x: ['a'] }).join(), /b is in no shard/);
  assert.match(shardProblems(['a'], { x: ['a'], y: ['a'] }).join(), /a is in x and y/);
  assert.match(shardProblems(['a'], { x: ['a', 'c'] }).join(), /x lists c, which is no part/);
});

test('a shard or a part nobody knows stops the run', () => {
  assert.throws(() => partsFor({ shard: 'other' }), /none of/);
  assert.throws(() => partsFor({ only: 'other' }), /no part to run/);
  assert.throws(() => partsFor({ shard: 'notes', only: 'growsAndGoesBack' }), /no part to run/);
});

test('CI runs each shard in one step, and the whole in none', () => {
  const workflow = readFileSync(new URL('../../../../.github/workflows/validate.yml', import.meta.url), 'utf8');
  const steps = workflow.split(/\n {6}- /).filter((step) => /run: npm run check:notepad$/m.test(step));
  assert.deepEqual(steps.map((step) => /^ {10}NOTEPAD_PARTS: (\S+)$/m.exec(step)?.[1]).sort(), Object.keys(SHARDS).sort());
});

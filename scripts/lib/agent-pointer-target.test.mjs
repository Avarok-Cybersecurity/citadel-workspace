import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentPointerTarget } from './agent-pointer-target.mjs';

const RELEASED = 'd3ec626900000000000000000000000000000000';
const OLDER = '6714ba2000000000000000000000000000000000';
const HEAD = '2d973304eaf046da674bd136376fcf069e02a1f7';

const base = { releasedTag: 'agent-v0.15.11', tagPointer: RELEASED, current: OLDER, head: HEAD, targetBehindCurrent: false };

test('the pointer moves to the commit the latest released tag records', () => {
  const r = agentPointerTarget(base);
  assert.equal(r.move, true);
  assert.equal(r.to, RELEASED);
});

test('an untagged agent master head is never picked', () => {
  const r = agentPointerTarget(base);
  assert.notEqual(r.to, HEAD);
  assert.match(r.reason, /2d973304 is not released/);
});

test('already at the latest tag: no change', () => {
  const r = agentPointerTarget({ ...base, current: RELEASED });
  assert.deepEqual({ move: r.move, to: r.to }, { move: false, to: RELEASED });
  assert.match(r.reason, /already at agent-v0.15.11/);
});

test('a pointer already past the release is not moved back', () => {
  const r = agentPointerTarget({ ...base, current: HEAD, targetBehindCurrent: true });
  assert.deepEqual({ move: r.move, to: r.to }, { move: false, to: HEAD });
  assert.match(r.reason, /not moved back/);
});

test('when master head IS the release, it is followed as the release', () => {
  const r = agentPointerTarget({ ...base, head: RELEASED });
  assert.equal(r.to, RELEASED);
  assert.doesNotMatch(r.reason, /not released/);
});

test('no released agent is an error, not a fallback to master', () => {
  assert.throws(() => agentPointerTarget({ ...base, releasedTag: null }), /no released agent-v\* tag/);
});

test('a tag pointer that is not a commit is refused', () => {
  assert.throws(() => agentPointerTarget({ ...base, tagPointer: '' }), /not a commit/);
  assert.throws(() => agentPointerTarget({ ...base, current: 'master' }), /not a commit/);
});

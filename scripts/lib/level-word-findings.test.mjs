// Run: node --test scripts/lib/level-word-findings.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelWordFindings } from './level-word-findings.mjs';

const texts = (source, file = 'x.tsx') => levelWordFindings(source, file).map((f) => f.text);
const none = (source, file) => assert.deepEqual(texts(source, file), []);

test('reads JSX text, whatever the case, with its line', () => {
  assert.deepEqual(levelWordFindings('const a = (\n  <p>No Nodes yet</p>\n);', 'x.tsx'), [{ line: 2, text: 'No Nodes yet' }]);
  assert.equal(texts('const a = <h4>Nodes</h4>;').length, 1);
});

test('reads attributes people meet, not the ones that address or style an element', () => {
  assert.equal(texts('const a = <input placeholder="Room name" aria-label={`${n}: node id`} />;').length, 2);
  none('const a = <div className="room office" data-testid="child-type-picker" id="node" key="office" />;');
});

test('reads sentences and label constants', () => {
  assert.equal(texts("toast('Could not delete', 'Failed to delete node. Please try again.');", 'x.ts').length, 1);
  assert.equal(texts("const copy = { label: 'Node' };", 'x.ts').length, 1);
  assert.equal(texts('const why = ok ? null : `Open an office or ${x} to edit`;', 'x.ts').length, 1);
});

test('does not read identifiers, ids, routes, imports, types, comments or logs', () => {
  none("import { node } from './room';\ntype T = 'office' | 'room';\n// the room\nconst node = { node_id: 1, kind: 'node' };", 'x.ts');
  none("if (t === 'office') go('/office/general?room=1'); debugLog('X', 'the node list is empty');", 'x.ts');
  none("describe('a room is a room', () => {});", 'x.ts');
  none('const why = "needs node_id, room-list, Node.js and nodeName";', 'x.ts');
});

test('refuses a level id put into text, and allows it in code', () => {
  assert.equal(texts('const a = <b>Edit {getEntityTypeString(node.entity_type)}</b>;').length, 1);
  assert.equal(texts('toast(`Default ${getEntityTypeString(t).toLowerCase()} updated`);', 'x.ts').length, 1);
  none('const t = getEntityTypeString(node.entity_type); go(`${getEntityTypeString(t)}:${id}`);', 'x.ts');
  none('const a = <Modal entityType={getEntityTypeString(t)} />;');
});

test('reads a Rust message, not a log line, a panic, a test or a comment', () => {
  assert.deepEqual(texts('fn f() { Err(format!("Node \'{}\' not found", id)) }', 'x.rs'), ["Node '…' not found"]);
  none('// the room\nfn f() { info!("node {id} created"); x.expect("the node exists"); let k = "citadel.node"; }', 'x.rs');
  none('#[cfg(test)]\nmod tests { const A: &str = "the office is open"; }', 'x.rs');
});

test('reads a page, not its link targets or code', () => {
  none('[General Chat](#/office/general) and `node`\n```ts\nscope: "office" | "room"\n```', 'x.md');
  assert.equal(texts('Browse the offices\n```\n├── Room A1\n```', 'x.md').length, 2);
  assert.deepEqual(levelWordFindings('<html>\n<!-- node -->\n<p class="node">Your room</p>', 'x.html'), [{ line: 3, text: 'Your room' }]);
});

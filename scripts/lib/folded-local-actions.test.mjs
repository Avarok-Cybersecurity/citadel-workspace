/** Local actions in jobs whose workspace becomes a folder (lib/folded-local-actions.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldedLocalActionOffences } from './folded-local-actions.mjs';

const FILES = {
  '.github/actions/shell-only/action.yml': 'runs:\n  using: composite\n  steps:\n    - run: echo\n      shell: bash\n',
  '.github/actions/nests/action.yml': 'runs:\n  using: composite\n  steps:\n    - uses: docker/login-action@v3\n',
  '.github/actions/posts/action.yml': "runs:\n  using: node20\n  main: index.js\n  post: post.js\n",
  'sdk/.github/actions/setup-rust/action.yml': 'runs:\n  using: composite\n  steps:\n    - run: echo\n      shell: bash\n',
};
const read = (path) => FILES[path] ?? null;
const job = (before, after) => `on:\n  workflow_call:\njobs:\n  docker:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v5\n${before}      - name: The workspace is sdk/ alone
        shell: bash
        run: bash -c "$(cat scripts/ci/workspace-is-folder.sh)" _ sdk\n${after}`;
const whys = (text) => foldedLocalActionOffences({ 'w.yml': text }, read).offences.map((o) => o.why);

test('a parent action of shell steps before the folder, and the folder\'s own action after it, are fine', () => {
  assert.deepEqual(whys(job('      - uses: ./.github/actions/shell-only\n', '      - uses: ./.github/actions/setup-rust\n')), []);
  assert.equal(foldedLocalActionOffences({ 'w.yml': job('', '') }, read).folded, 1);
});

test('a parent action before the folder that runs another action, or has a post step, is refused', () => {
  assert.match(whys(job('      - uses: ./.github/actions/nests\n', ''))[0], /runs another action, which may have a post step/);
  assert.match(whys(job('      - uses: ./.github/actions/posts\n', ''))[0], /has a post step/);
});

test('an action after the folder that only the parent has is refused', () => {
  assert.match(whys(job('', '      - uses: ./.github/actions/shell-only\n'))[0], /after its workspace became sdk\/, which has no such action/);
});

test('a job with no folder step is not judged', () => {
  const plain = 'on:\n  push:\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: ./.github/actions/nests\n';
  assert.deepEqual(foldedLocalActionOffences({ 'w.yml': plain }, read), { offences: [], folded: 0 });
});

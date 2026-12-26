import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, sideBySide } from './side-by-side.mjs';

test('results keep the order of the items, and no more than the limit run at once', async () => {
  let running = 0;
  let most = 0;
  const got = await sideBySide([30, 5, 20, 1], async (ms) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, ms));
    running--;
    return ms * 2;
  }, 2);
  assert.deepEqual(got, [60, 10, 40, 2]);
  assert.equal(most, 2);
});

test('one that throws fails the whole, and a limit of none is refused', async () => {
  await assert.rejects(sideBySide([1, 2], async (n) => { if (n === 2) throw new Error('no'); }, 2), /no/);
  await assert.rejects(sideBySide([1], async () => {}, 0), /limit/);
});

test('a command answers with its status and both streams; one that cannot start rejects', async () => {
  assert.deepEqual(await run(process.execPath, ['-e', 'console.log(1);console.error(2);process.exit(3)'], {}), { status: 3, stdout: '1\n', stderr: '2\n' });
  await assert.rejects(run('no-such-command-here', [], {}), /ENOENT/);
});

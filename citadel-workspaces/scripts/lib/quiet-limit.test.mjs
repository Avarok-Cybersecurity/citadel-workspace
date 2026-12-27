import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { watchQuiet } from './quiet-limit.mjs';

test('a run that keeps reporting never ends, however long; one that goes quiet does, with what it was in', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const quiet = [];
    const watch = watchQuiet({ limitMs: 5000, onQuiet: (doing) => quiet.push(doing) });
    for (let i = 0; i < 50; i++) { watch.heard(`check ${i}`); mock.timers.tick(4999); }
    assert.deepEqual(quiet, []);
    mock.timers.tick(1);
    assert.deepEqual(quiet, ['check 49']);
    watch.heard('last');
    watch.stop();
    mock.timers.tick(50_000);
    assert.deepEqual(quiet, ['check 49']);
  } finally { mock.timers.reset(); }
});

test('time the machine slept is not quiet time', async () => {
  // Stopped and continued, a process sees what a sleeping laptop does: the clock moved on, and it did not run.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { watchQuiet } from ${JSON.stringify(new URL('./quiet-limit.mjs', import.meta.url).href)};
    watchQuiet({ limitMs: 3000, onQuiet: () => { console.log('quiet'); process.exit(1); } }).heard('a check');
    console.log('started');
    setTimeout(() => process.exit(0), 4000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  child.kill('SIGSTOP');
  await new Promise((done) => setTimeout(done, 5000));
  child.kill('SIGCONT');
  assert.deepEqual(await once(child, 'close'), [0, null]);
});

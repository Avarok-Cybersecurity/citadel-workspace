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
  // It stops itself, with its exit timer running and nothing counted, so waking makes one count and then ends it,
  // however fast either process is. Stopped from here, it could stop before that timer was set, and count on awake.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { watchQuiet } from ${JSON.stringify(new URL('./quiet-limit.mjs', import.meta.url).href)};
    watchQuiet({ limitMs: 3000, onQuiet: () => { console.log('quiet'); process.exit(1); } }).heard('a check');
    setTimeout(() => process.exit(0), 4000);
    console.log('asleep');
    process.kill(process.pid, 'SIGSTOP');`], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  await once(child.stdout, 'data');
  await new Promise((done) => setTimeout(done, 5000));
  // Again until it ends: a first one sent before a slow child had stopped would wake nothing.
  const wake = setInterval(() => child.kill('SIGCONT'), 200);
  try { assert.deepEqual(await closed, [0, null]); } finally { clearInterval(wake); }
});

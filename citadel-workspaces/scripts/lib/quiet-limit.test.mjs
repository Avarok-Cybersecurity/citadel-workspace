import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { watchQuiet } from './quiet-limit.mjs';

test('a run that keeps reporting never ends, however long; one that goes quiet does, with what it was in', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const quiet = [];
    const watch = watchQuiet({ limitMs: 1000, onQuiet: (doing) => quiet.push(doing) });
    for (let i = 0; i < 50; i++) { watch.heard(`check ${i}`); mock.timers.tick(999); }
    assert.deepEqual(quiet, []);
    mock.timers.tick(1);
    assert.deepEqual(quiet, ['check 49']);
    watch.heard('last');
    watch.stop();
    mock.timers.tick(5000);
    assert.deepEqual(quiet, ['check 49']);
  } finally { mock.timers.reset(); }
});

import { afterEach } from 'vitest';

/**
 * Radix FocusScope -- inside every Dialog, AlertDialog, Popover, Sheet and menu here -- restores
 * focus on unmount from a `setTimeout(0)` that builds a `CustomEvent`. A test that ends with one
 * open has it unmounted by Testing Library's cleanup, in afterEach, so that timer is still pending
 * when the file's last hook returns. Vitest tears the jsdom environment down as soon as the worker
 * is told to stop; when that wins the race, the timer runs with Node's own `CustomEvent` back in
 * the global scope, jsdom refuses it ("parameter 1 is not of type 'Event'"), and the run exits 1
 * on an unhandled error after every test passed.
 *
 * One macrotask after cleanup lets every such timer run while its window is still there. Hooks
 * from this setup file run after the test file's own (vitest's default `stack` order), so this
 * follows Testing Library's cleanup; the-dialog-a-test-leaves-open-settles.test.tsx proves it. The
 * real `setTimeout` is held from load: a test that leaves fake timers installed faked Radix's
 * timer too, which then never runs on its own, and waiting on a fake one would hang.
 */
const realSetTimeout: typeof setTimeout = globalThis.setTimeout;

afterEach(async (): Promise<void> => {
  await new Promise<void>((resolve) => { realSetTimeout(resolve, 0); });
});

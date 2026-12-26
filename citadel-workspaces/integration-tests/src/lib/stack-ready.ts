import { warmUp } from './page-warm-up.js';
import { waitForServicesAlive } from './utils.js';

let warmedUp: boolean = false;

/**
 * Waits until the stack can be measured: its services answer, and the UI server has served the page once
 * (page-warm-up.ts). Once per process is enough: nothing here restarts the ui service.
 */
export async function waitForStackReady(timeoutMs: number, pollMs: number): Promise<void> {
  await waitForServicesAlive(timeoutMs, pollMs);
  if (warmedUp) return;
  await warmUp();
  warmedUp = true;
}

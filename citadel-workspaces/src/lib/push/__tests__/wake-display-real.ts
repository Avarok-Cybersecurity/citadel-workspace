/**
 * public/wake-seal/wake-display.js, the real file, run as the worker and the page run it: a
 * classic script defining `CitadelWakeDisplay` on the scope it runs in. Returns that scope.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';

export function wakeDisplayScope(): Record<string, unknown> {
  const scope: Record<string, unknown> = {};
  runInContext(readFileSync(resolve(__dirname, '../../../../public/wake-seal/wake-display.js'), 'utf8'), createContext(scope));
  return scope;
}

/**
 * Ids and a clock for bubbles shown at Send, counted so a test can name them: `local-1`, `local-2`, ...
 * The clock starts at 1000 and steps by one per reading (rationale: distinct, rising times keep the
 * order of quick sends observable without a real clock).
 */
import type { LocalSendIds } from '../../peer-transport';

export function countedLocalSendIds(): LocalSendIds {
  let ids: number = 0;
  let time: number = 999;
  return { mintId: (): string => `local-${++ids}`, now: (): number => ++time };
}

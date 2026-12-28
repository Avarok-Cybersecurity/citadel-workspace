/**
 * That this tab already reloaded, unasked, out of the build it still runs. A site can name a build it
 * does not serve yet (a deploy half way round the edge): the reload then lands on the old one again, and
 * whatever reloads by itself must not repeat it. Shared by the silent update and the not-found page, so
 * the two together reload once.
 */
import { BUILD_SEQ } from '@/lib/multi-instance/build-identity';
import { debugLog } from '@/lib/debug-config';
import { sessionGet, sessionSet } from '@/lib/safe-session-storage';

const LEFT_KEY: string = 'citadel:left-build';

export function markLeavingThisBuild(): void {
  // Without storage nothing reloads by itself (draft-handoff.ts `storageTakes`), so nothing can repeat it.
  if (!sessionSet(LEFT_KEY, String(BUILD_SEQ))) debugLog('PWA', 'The session store cannot keep which build was left');
}

export function alreadyLeftThisBuild(): boolean {
  return sessionGet(LEFT_KEY) === String(BUILD_SEQ);
}

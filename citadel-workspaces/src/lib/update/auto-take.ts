/**
 * An update taken without a press (update-surface.ts `auto`): the page and the agent disagree and
 * a newer page is there, so the page as it stands cannot be relied on, and loading the newer one
 * is the whole fix. It waits for a moment a reload costs nothing (pwa/reload-safety.ts) and is
 * made once per build: a page that comes back as the same build asks instead of reloading again.
 * Pure but for the storage it is handed.
 */
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';
import type { UpdateSurface } from './update-surface';

export const AUTO_TAKEN_KEY: string = 'citadel:auto-update-from';

export interface AutoTakeIO {
  readonly surface: UpdateSurface;
  /** Nothing holds a reload: no call, upload or unsaved edit. */
  readonly reloadIsSafe: boolean;
  /** This build's seq (multi-instance/build-identity.ts). */
  readonly runningSeq: number;
  /** This tab's sessionStorage; null where it is refused, and then nothing is taken unasked. */
  readonly storage: HandoffStorage | null;
}

/** True when the update should be taken now, and remembers that it was for this build. */
export function takeUnasked(io: AutoTakeIO): boolean {
  if (io.surface.kind !== 'offer' || !io.surface.auto || !io.reloadIsSafe || io.storage === null) return false;
  const mark: string = String(io.runningSeq);
  try {
    if (io.storage.getItem(AUTO_TAKEN_KEY) === mark) return false;
    io.storage.setItem(AUTO_TAKEN_KEY, mark);
    return true;
  } catch (error: unknown) {
    // A storage that cannot remember the reload would allow a loop: ask instead.
    debugLog('Update', 'The unasked update cannot be remembered, so it is not taken', error);
    return false;
  }
}

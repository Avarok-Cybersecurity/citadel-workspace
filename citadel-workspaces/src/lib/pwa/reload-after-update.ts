/**
 * The reload an update ends in: leave this build's number for the next page to compare (updated-mark.ts),
 * and while the banner shows the update, let "Updated. Reloading…" stand, its bar full, for
 * UPDATE_DONE_HOLD_MS first. The edge where update-progress.ts meets the page's reload.
 */
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { sayPageReloads } from '@/lib/page-reload';
import { BUILD_SEQ } from '@/lib/multi-instance/build-identity';
import { markReloadingFrom } from './updated-mark';
import { tellUpdateProgress, updateProgress, UPDATE_DONE_HOLD_MS } from './update-progress';

export function reloadAfterUpdate(reload: () => void): void {
  markReloadingFrom(browserSessionStorage(), BUILD_SEQ);
  tellUpdateProgress({ kind: 'step', step: 'reload' });
  sayPageReloads({ into: 'newer-build', carriesAll: false });
  if (updateProgress.get().kind === 'running') window.setTimeout(reload, UPDATE_DONE_HOLD_MS);
  else reload();
}

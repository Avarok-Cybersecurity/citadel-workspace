/**
 * When a page that must not go on running (the kill switch, a missing page part) may reload itself.
 *
 * It waits for the moment a reload costs nothing, a minute at most. After that a call ends, having said
 * so (components/call/CallEndsNotice.tsx), and drafts, edits and unsent messages go with the reload
 * (chat/draft-handoff.ts), shown again and not sent. A chosen file is not waited for: its chat asks for
 * it again. What cannot be carried keeps the page: an upload or a document's edit only it holds, or
 * text this tab's storage refuses. Then the person is asked instead.
 */
import { reloadKeepsText, type HandoffStorage } from '@/lib/chat/draft-handoff';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { reloadHolds, reloadSafeWithin, type ReloadHold } from './reload-safety';

export const LAST_RESORT_WAIT_MS: number = 60_000;

const LOST_WITH_THE_PAGE: Readonly<Record<ReloadHold, boolean>> = {
  call: false, 'unsent message': false, 'message edit': false, 'chosen file': false, upload: true, 'unsaved edit': true,
};

/** When the reload being waited for comes; null while none is. */
export const lastResortAt: ValueStore<number | null> = createValueStore<number | null>('last-resort-reload', null);

/** Whether a reload now would come through with everything the page holds, a call aside. */
export function canReloadAnyway(storage: HandoffStorage | null): boolean {
  return !reloadHolds().some((h: ReloadHold): boolean => LOST_WITH_THE_PAGE[h]) && reloadKeepsText(storage);
}

export async function nothingLeftToLose(storage: HandoffStorage | null): Promise<boolean> {
  const at: number = lastResortAt.get() ?? Date.now() + LAST_RESORT_WAIT_MS;
  lastResortAt.set(at);
  await reloadSafeWithin(Math.max(0, at - Date.now()), 'chosen file');
  lastResortAt.set(null);
  return canReloadAnyway(storage);
}

/**
 * Leaving a signed-in page for sign-in, the agent or the server picker, keeping where the visitor
 * was so the post-sign-in path brings them back (pending-destination.ts). The workspace loader's
 * three exits all go through here.
 */
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';
import { keepDestination } from './pending-destination';

export interface Here {
  readonly pathname: string;
  readonly search: string;
}

export function leaveKeepingDestination(
  here: Here,
  to: string,
  navigate: (path: string) => void,
  storage: HandoffStorage | null,
  nowMs: number,
): void {
  const page: string = `${here.pathname}${here.search}`;
  // A page that is no destination (/connect, /agent) is left behind by design; where storage is
  // refused, sign-in lands on the workspace, as it did.
  if (!keepDestination(page, storage, nowMs)) debugLog('Destinations', 'not kept for after sign-in', page);
  navigate(to);
}

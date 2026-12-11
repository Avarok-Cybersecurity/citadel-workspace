/**
 * This window was let go of its session: another window took it over.
 *
 * The agent tells every window attached to a session its role whenever the set
 * changes (SessionRoleNotification, agent 0.8.6). `Detached` means this one no
 * longer receives the session -- someone moved it to another window -- and
 * left alone the tab would look signed in while nothing arrived. It is offered
 * the session back, the way a tab finding it held elsewhere at start is.
 *
 * A window can also miss that notice (its socket was down at the time). Then the
 * agent's refusal of whatever it asks next is the first it hears.
 */
import { getSelectedUser, type TabUserContext } from '@/lib/tab-context';
import { eventEmitter } from '@/lib/event-emitter';
import { errorLog } from '@/lib/debug-config';
import { refusedSession } from './ownership-refusal';

/** Said where the account was proved and the window is still not attached: something else took it. */
export const NOT_BACK_COPY: string = 'This window could not open the account again. Another window may have just taken it; try once more.';

export interface TabAccount { cid: bigint; username: string }

function roleIn(message: unknown): { cid: bigint; role: unknown } | null {
  const m: Record<string, unknown> = (message ?? {}) as Record<string, unknown>;
  const n: unknown = (m.Response as Record<string, unknown> | undefined)?.SessionRoleNotification ?? m.SessionRoleNotification;
  if (typeof n !== 'object' || n === null) return null;
  const { cid, role }: { cid?: unknown; role?: unknown } = n as { cid?: unknown; role?: unknown };
  return typeof cid === 'bigint' ? { cid, role } : null;
}

/** The session `message` says this window was detached from, if it says so. */
export function detachedFrom(message: unknown): bigint | null {
  const found: { cid: bigint; role: unknown } | null = roleIn(message);
  return found?.role === 'Detached' ? found.cid : null;
}

/** The session `message` says this window is attached to, if it says so. */
function attachedTo(message: unknown): bigint | null {
  const found: { cid: bigint; role: unknown } | null = roleIn(message);
  return found !== null && found.role !== 'Detached' ? found.cid : null;
}

/** Calls `tell` with this tab's account whenever `about` finds its session in a message; answers the unsubscribe. */
function whenAboutThisTab(about: (message: unknown) => bigint | null, tell: (account: TabAccount) => void): () => void {
  return eventEmitter.on('websocket-message', (message: unknown): void => {
    const cid: bigint | null = about(message);
    if (cid === null) return;
    getSelectedUser().then((tab: TabUserContext | null) => {
      if (tab?.selectedCid === cid && tab.selectedUsername) tell({ cid, username: tab.selectedUsername });
    }, (error: unknown) => errorLog('Sessions', "this tab's account could not be read to say what became of its session", error));
  });
}

/** This tab's own session was detached from this window. */
export const onThisTabDetached = (tell: (account: TabAccount) => void): (() => void) => whenAboutThisTab(detachedFrom, tell);

/** This window is attached to this tab's session, with others (a window alone in one is not told). */
export const onThisTabAttached = (tell: (account: TabAccount) => void): (() => void) => whenAboutThisTab(attachedTo, tell);

/** The agent refused a request for this tab's session, because this window is not attached to it. */
export const onThisTabRefused = (tell: (account: TabAccount) => void): (() => void) => whenAboutThisTab(refusedSession, tell);

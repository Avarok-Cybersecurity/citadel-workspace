/**
 * Whether reloading this page now would cost the user something a reload cannot carry.
 *
 * The app reloads a stale tab by itself when nobody is looking (stale-auto-reload.ts). Drafts
 * survive that (draft-handoff.ts), and so do Docs edits (local-edits.ts); these hold it:
 * - a call in progress, which the reload would hang up;
 * - a file being uploaded from this page, whose bytes only this page holds;
 * - a file chosen in a chat and not sent, whose bytes only this page holds;
 * - an unsaved edit, which lives in the editor's component state;
 * - a half-made change to a sent message (chat/unfinished-edits.ts);
 * - a message no agent has taken (chat/unsent-messages.ts), until one has.
 * Each holds the reload while it lasts; the reload waits until nothing does.
 */
import { notifyEach } from '@/lib/notify-listeners';

export type ReloadHold = 'call' | 'upload' | 'chosen file' | 'unsaved edit' | 'message edit' | 'unsent message';

const holds: Map<symbol, ReloadHold> = new Map<symbol, ReloadHold>();
const listeners: Set<() => void> = new Set<() => void>();

/** Hold reloads for `reason` until the returned release is called (once; again is a no-op). */
export function holdReload(reason: ReloadHold): () => void {
  const key: symbol = Symbol(reason);
  holds.set(key, reason);
  return (): void => {
    if (holds.delete(key)) notifyEach(listeners, 'reload-safety');
  };
}

export function reloadIsSafe(): boolean {
  return holds.size === 0;
}

/** What holds reloads now, each once. */
export function reloadHolds(): ReloadHold[] {
  return [...new Set(holds.values())];
}

/** Calls back when the last hold is released. */
export function onReloadSafe(listener: () => void): () => void {
  const released = (): void => { if (reloadIsSafe()) listener(); };
  listeners.add(released);
  return (): void => { listeners.delete(released); };
}

/** Resolves once nothing but `ignoring` holds a reload, or after `ms` whatever does. */
export function reloadSafeWithin(ms: number, ignoring: ReloadHold | null): Promise<void> {
  const free = (): boolean => [...holds.values()].every((h: ReloadHold): boolean => h === ignoring);
  if (free()) return Promise.resolve();
  return new Promise<void>((resolve: () => void): void => {
    const done = (): void => { listeners.delete(released); clearTimeout(timer); resolve(); };
    const released = (): void => { if (free()) done(); };
    listeners.add(released);
    const timer: ReturnType<typeof setTimeout> = setTimeout(done, ms);
  });
}

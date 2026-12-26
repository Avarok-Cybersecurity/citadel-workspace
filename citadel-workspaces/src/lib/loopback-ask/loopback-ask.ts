/**
 * "Allow access to Citadel Agent" (owner-approved 2026-12-14): the press that has Chrome ask for
 * local-network access, and what the page knows about the answer.
 *
 * The page never raises Chrome's prompt on its own; the press dials the installed agent, and the
 * dial is what makes Chrome ask. Granted is learnt four ways, any one of which is enough to put the
 * action away, so it goes even when Chrome never fires `change`:
 *  1. the permission's `change` event;
 *  2. the press's own dial answering (it could not have without access);
 *  3. a re-query when the page regains focus or becomes visible;
 *  4. a re-query every ASK_REQUERY_MS while the page waits on Chrome, for at most ASK_WAIT_CAP_MS.
 *
 * Pure: the readings, the press and the timers are the edges' (use-loopback-access.ts,
 * use-loopback-state.ts, press-allow-access.ts); this module only folds them into one state.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { LoopbackAccess } from '@/lib/loopback-permission';

export const ASK_REQUERY_MS: number = 1000;
export const ASK_WAIT_CAP_MS: number = 60_000;
/** How long "Access allowed" stays before the action folds away. */
export const ASK_GRANTED_HOLD_MS: number = 800;

export type AskPhase = 'idle' | 'waiting' | 'granted' | 'denied';

export interface LoopbackAsk {
  readonly phase: AskPhase;
  /** The permission as last read for this page (accessForPage applied). */
  readonly access: LoopbackAccess;
  /** Granted, and "Access allowed" has been shown for ASK_GRANTED_HOLD_MS. */
  readonly folded: boolean;
}

export type AskEvent =
  | { readonly kind: 'read'; readonly access: LoopbackAccess }
  | { readonly kind: 'press' }
  | { readonly kind: 'dial'; readonly answered: boolean }
  | { readonly kind: 'gave-up' }
  /** A probe found Chrome's permission at `prompt` and dialled nothing: an earlier answer no longer holds. */
  | { readonly kind: 'not-asked' }
  | { readonly kind: 'fold' };

export const ASK_START: LoopbackAsk = { phase: 'idle', access: 'unknown', folded: false };

/** Whether the action was on screen: only then is "Access allowed" said before it goes. */
const wasShown = (s: LoopbackAsk): boolean => s.phase !== 'idle' || s.access === 'prompt';
const granted = (s: LoopbackAsk, from: LoopbackAsk): LoopbackAsk => (s.phase === 'granted' ? s : { ...s, phase: 'granted', folded: !wasShown(from) });

export function nextAsk(s: LoopbackAsk, e: AskEvent): LoopbackAsk {
  switch (e.kind) {
    case 'read': {
      const read: LoopbackAsk = { ...s, access: e.access };
      if (e.access === 'granted') return granted(read, s);
      if (e.access === 'denied') return { ...read, phase: 'denied', folded: false };
      // A dial that answered proved access: a stale 'prompt' read does not bring the action back.
      if (s.phase === 'granted' || s.phase === 'waiting') return read;
      return { ...read, phase: 'idle' };
    }
    case 'press':
      return s.phase === 'idle' ? { ...s, phase: 'waiting' } : s;
    case 'dial':
      return e.answered ? granted(s, s) : s;
    case 'not-asked':
      return s.phase === 'granted' ? { phase: 'idle', access: 'prompt', folded: false } : { ...s, access: 'prompt' };
    case 'gave-up':
      return s.phase === 'waiting' ? { ...s, phase: 'idle' } : s;
    case 'fold':
      return s.phase === 'granted' ? { ...s, folded: true } : s;
  }
}

export type AskView = 'idle' | 'waiting' | 'granted' | 'denied' | null;

/** What the action shows, or null when it is not on screen. `askable`: loopbackAskable. */
export function askView(s: LoopbackAsk, askable: boolean): AskView {
  if (!askable) return null;
  if (s.phase === 'granted') return s.folded ? null : 'granted';
  if (s.phase === 'denied') return 'denied';
  if (s.phase === 'waiting') return 'waiting';
  return s.access === 'prompt' ? 'idle' : null;
}

/** The access the rest of the page acts on: a dial that answered counts as granted. */
export function effectiveAccess(s: LoopbackAsk, read: LoopbackAccess): LoopbackAccess {
  return s.phase === 'granted' && read !== 'denied' ? 'granted' : read;
}

export const loopbackAsk: ValueStore<LoopbackAsk> = createValueStore<LoopbackAsk>('loopback-ask', ASK_START);

export function tellLoopbackAsk(e: AskEvent): void {
  const now: LoopbackAsk = loopbackAsk.get();
  const next: LoopbackAsk = nextAsk(now, e);
  if (next.phase !== now.phase || next.access !== now.access || next.folded !== now.folded) loopbackAsk.set(next);
}

/** Set while the first screen's card holds the action (AllowAccess): the pill then leaves it to the card. */
export const allowAccessInCard: ValueStore<boolean> = createValueStore<boolean>('allow-access-in-card', false);

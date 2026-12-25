/**
 * The display rules of one account on one server, as kept on this browser, for the notification
 * designer: read once, and each change saved as it is made. A save the store refuses puts the
 * previous rules back and says so.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { describeFailure } from '@/lib/failure-message';
import type { WakeDisplayCore, WakeRules, WakeRulesStore } from '@/lib/push/wake-display';

export interface WakeDisplayIO {
  core: () => Promise<WakeDisplayCore>;
  store: (core: WakeDisplayCore) => WakeRulesStore;
}

export type WakeDesignerView =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | {
    status: 'ready';
    core: WakeDisplayCore;
    /** What the designer edits: what is kept, or the defaults when nothing readable is. */
    rules: WakeRules;
    /** What the worker reads now: null for nothing kept, and possibly not a rule set. */
    kept: unknown;
    /** A change this browser did not keep: saving `next` again is the way out. */
    notSaved: { message: string; next: WakeRules } | null;
  };

export interface WakeDesigner {
  view: WakeDesignerView;
  /** Settles once the store has answered; a refusal is said in `notSaved`, never thrown. */
  save: (next: WakeRules) => Promise<void>;
}

export function useWakeDisplayRules(io: WakeDisplayIO, server: string, account: string): WakeDesigner {
  const [view, setView] = useState<WakeDesignerView>({ status: 'loading' });
  const store: MutableRefObject<WakeRulesStore | null> = useRef<WakeRulesStore | null>(null);

  useEffect(() => {
    let live: boolean = true;
    setView({ status: 'loading' });
    void (async (): Promise<void> => {
      const core: WakeDisplayCore = await io.core();
      store.current = io.store(core);
      const kept: unknown = await store.current.get(server, account);
      const rules: WakeRules = core.isRules(kept) ? kept : core.DEFAULT_RULES;
      if (live) setView({ status: 'ready', core, rules, kept, notSaved: null });
    })().catch((error: unknown) => {
      if (live) setView({ status: 'failed', message: describeFailure(error, 'The notification display rules could not be read.') });
    });
    return (): void => { live = false; };
  }, [io, server, account]);

  const save: (next: WakeRules) => Promise<void> = useCallback(async (next: WakeRules): Promise<void> => {
    if (view.status !== 'ready' || store.current === null) return;
    const before: WakeRules = view.rules;
    const keptBefore: unknown = view.kept;
    setView({ ...view, rules: next, kept: next, notSaved: null });
    try {
      await store.current.put(server, account, next);
    } catch (error: unknown) {
      const message: string = `The change was not saved: ${describeFailure(error, 'this browser did not keep it')}`;
      setView((now: WakeDesignerView) => (now.status === 'ready'
        ? { ...now, rules: before, kept: keptBefore, notSaved: { message, next } }
        : now));
    }
  }, [view, server, account]);

  return { view, save };
}

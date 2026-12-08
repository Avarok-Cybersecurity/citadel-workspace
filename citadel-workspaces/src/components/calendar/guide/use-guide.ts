/**
 * The guide's state where the Calendar keeps it: the slide show in progress, if any, whether the
 * row is folded (read once from this device, written on each change), and what the last finished
 * task did.
 */
import { useCallback, useEffect, useState } from 'react';
import { answer, back, start, type GuideAnswer, type GuideState, type GuideTask, type GuideWorld } from '@/lib/calendar/guide/guide-flow';
import type { GuidePrefs } from '@/lib/calendar/guide/guide-prefs';

export interface Guide {
  readonly state: GuideState | null;
  /** Null until this device's setting is read: the row is not drawn folded or open until it is. */
  readonly minimised: boolean | null;
  readonly said: string | null;
  readonly begin: (task: GuideTask) => void;
  readonly reply: (value: GuideAnswer) => void;
  readonly back: () => void;
  readonly close: () => void;
  readonly done: (said: string) => void;
  readonly minimise: (minimised: boolean) => void;
}

export function useGuide(prefs: GuidePrefs, world: GuideWorld): Guide {
  const [state, setState] = useState<GuideState | null>(null);
  const [minimised, setMinimised] = useState<boolean | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    let live: boolean = true;
    prefs.readMinimised().then((held: boolean | null): void => { if (live) setMinimised(held === true); }, (e: unknown): void => {
      console.error('[calendar] whether the guide is folded on this device could not be read; it is shown', e);
      if (live) setMinimised(false);
    });
    return (): void => { live = false; };
  }, [prefs]);
  const minimise: (next: boolean) => void = useCallback((next: boolean): void => {
    setMinimised(next);
    prefs.writeMinimised(next).catch((e: unknown): void => console.error('[calendar] whether the guide is folded could not be kept on this device', e));
  }, [prefs]);
  return {
    state, minimised, said, minimise,
    begin: (task: GuideTask): void => { setSaid(null); setState(start(task, world)); },
    reply: (value: GuideAnswer): void => {
      if (state === null) return;
      const next: { state: GuideState; done: boolean } = answer(state, value, world);
      if (!next.done) setState(next.state);
    },
    back: (): void => setState(state === null ? null : back(state)),
    close: (): void => setState(null),
    done: (text: string): void => { setState(null); setSaid(text); },
  };
}

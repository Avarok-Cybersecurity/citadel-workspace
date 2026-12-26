/**
 * Which of a call's health hints are shown: only those that held across several readings.
 *
 * One reading is one second of counters, and a second's count is at the mercy of when the timer
 * fired: a reading that lands between two bursts of frames sees none received while fifty a second
 * arrive. Shown straight from each reading, a hint flashed on for a second and off again, which is
 * worse than none: it tells a person something is wrong, then that it is not, then that it is.
 *
 * Hysteresis: a hint appears after APPEAR consecutive readings that find it and, once shown, stays
 * until CLEAR consecutive readings that do not. Alternating readings can therefore never show one.
 * Pure: hints in, the shown set out, with the counts carried in the returned state.
 */
import type { HealthHint } from './call-health-hints';

export interface HintHysteresis {
  /** Consecutive readings that must find a hint before it is shown. */
  appearAfter: number;
  /** Consecutive readings that must not find a shown hint before it goes. */
  clearAfter: number;
}

/** Three seconds each way: past any one stats window's jitter, short of making a person wait. */
export const HINT_HYSTERESIS: HintHysteresis = { appearAfter: 3, clearAfter: 3 };

interface Tracked {
  /** The latest wording, from the last reading that found it. */
  hint: HealthHint;
  /** Consecutive readings that found it (while hidden) or did not (while shown). */
  run: number;
  shown: boolean;
}

export interface SteadyHints {
  tracked: ReadonlyMap<string, Tracked>;
  /** In first-seen order, so the hint at the top does not change places. */
  shown: HealthHint[];
}

export const NO_STEADY_HINTS: SteadyHints = { tracked: new Map(), shown: [] };

export function nextSteadyHints(previous: SteadyHints, found: readonly HealthHint[], rule: HintHysteresis): SteadyHints {
  const tracked: Map<string, Tracked> = new Map();
  const present: Map<string, HealthHint> = new Map(found.map((hint: HealthHint): [string, HealthHint] => [hint.id, hint]));
  for (const [id, before] of previous.tracked) {
    const now: HealthHint | undefined = present.get(id);
    if (before.shown) {
      const run: number = now === undefined ? before.run + 1 : 0;
      if (run < rule.clearAfter) tracked.set(id, { hint: now ?? before.hint, run, shown: true });
    } else if (now !== undefined) {
      const run: number = before.run + 1;
      tracked.set(id, { hint: now, run: run >= rule.appearAfter ? 0 : run, shown: run >= rule.appearAfter });
    }
  }
  for (const hint of found) {
    if (tracked.has(hint.id)) continue;
    const shown: boolean = rule.appearAfter <= 1;
    tracked.set(hint.id, { hint, run: shown ? 0 : 1, shown });
  }
  return { tracked, shown: [...tracked.values()].filter((t: Tracked): boolean => t.shown).map((t: Tracked): HealthHint => t.hint) };
}

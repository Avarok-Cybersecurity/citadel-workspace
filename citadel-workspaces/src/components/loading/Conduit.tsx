import '@/styles/loading.css';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ConduitMark, type ConduitState } from './ConduitMark';
import { markLeaves, markTakesOver } from './hand-over';
import { PARTS, SCREEN_MARK_PX } from './mark-paths';

/** A step that has run this long is said to be slow. */
export const LONG_MS: number = 15_000;
export const TAKING_LONG: string = 'Taking longer than usual. Still trying.';

/** The mark's width in px: alone on the screen, in a panel. */
const MARK_PX: Readonly<Record<ConduitPlace, number>> = { screen: SCREEN_MARK_PX, panel: 96 };

export type ConduitPlace = 'screen' | 'panel';

export interface ConduitProps {
  readonly place: ConduitPlace;
  /** The step in hand, in words; or, once it failed, what failed. */
  readonly says: string;
  /** Whether `says` is drawn, or only spoken: a wait that is over in a moment should not flash words. */
  readonly words: 'drawn' | 'spoken';
  /** A second line: bytes so far, or what to do about a failure. */
  readonly detail: string | null;
  /** What is finished, 0 to 1; null while nothing says how much. */
  readonly progress: number | null;
  readonly failed: boolean;
  /** What can be done, under the words. */
  readonly actions: ReactNode;
  /** What can be done only once the step takes long. */
  readonly actionsWhenLong: ReactNode;
}

function useTakesLong(step: string, counting: boolean): boolean {
  const [slow, setSlow] = useState<string | null>(null);
  useEffect(() => {
    setSlow(null);
    if (!counting) return undefined;
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setSlow(step), LONG_MS);
    return (): void => clearTimeout(timer);
  }, [step, counting]);
  return counting && slow === step;
}

/**
 * The loader for big loads: the workspace, a route, a connection, a whole panel. It draws nothing
 * for its first 200 ms, then arrives softly (styles/loading.css), and leaves as softly as it came.
 */
export function Conduit({ place, says, words, detail, progress, failed, actions, actionsWhenLong }: ConduitProps): JSX.Element {
  const mark: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const long: boolean = useTakesLong(says, !failed);
  const state: ConduitState = failed ? 'fail' : long ? 'long' : 'run';
  const second: string | null = long ? TAKING_LONG : detail;

  useLayoutEffect(() => {
    const el: HTMLElement | null = mark.current?.querySelector<HTMLElement>('.conduit-mark') ?? null;
    if (el === null) return undefined;
    if (place === 'screen') markTakesOver(el);
    return (): void => markLeaves(el);
  }, [place]);

  return (
    <div className="conduit" data-place={place} data-state={state}>
      <div
        ref={mark}
        {...(failed ? {} : {
          role: 'progressbar', 'aria-label': says, 'aria-valuetext': detail ?? undefined,
          ...(progress === null ? {} : { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(progress * 100) }),
        })}
      >
        <ConduitMark state={state} finished={progress === null ? 0 : Math.floor(progress * PARTS)} size={MARK_PX[place]} />
      </div>
      <div className={words === 'drawn' ? 'conduit-words' : 'sr-only'}>
        {/* Two regions that stay while their text changes: each step, and its slowness, is said once. */}
        <p role="status" className="conduit-says"><span key={says}>{says}</span></p>
        <p role={long || failed ? 'status' : undefined} aria-hidden={long || failed ? undefined : true} className="conduit-detail"><span key={second}>{second}</span></p>
      </div>
      {actions}
      {long && actionsWhenLong}
    </div>
  );
}

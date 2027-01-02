/**
 * The start bar of an account's desktops: which one it chose (use-kept-bar.ts) and that bar,
 * loaded. Only the bar in use is fetched. While another is on its way the one in use stays, so
 * choosing never blanks it.
 */
import { useEffect, useState } from 'react';
import type { BarId } from '@/lib/desktop/bars/bar-spec';
import type { BarPort } from '@/lib/desktop/desk-store';
import { errorLog } from '@/lib/debug-config';
import { loadBar } from '.';
import type { StartBar } from './start-bar';
import { useKeptBar } from './use-kept-bar';

export interface ChosenBar {
  /** null until the first bar has arrived. */
  readonly bar: StartBar | null;
  readonly chosen: BarId;
  readonly choose: (id: BarId) => void;
}

export function useStartBar(port: BarPort | null, load: (id: BarId) => Promise<StartBar> = loadBar): ChosenBar {
  const { chosen, read, choose } = useKeptBar(port);
  const [loaded, setLoaded] = useState<StartBar | null>(null);
  useEffect((): (() => void) | undefined => {
    if (!read) return undefined;
    let live: boolean = true;
    load(chosen).then((arrived: StartBar): void => { if (live) setLoaded(arrived); })
      .catch((error: unknown): void => errorLog('Desktop', `the ${chosen} start bar could not be loaded`, error));
    return (): void => { live = false; };
  }, [chosen, read, load]);
  return { bar: loaded, chosen, choose };
}

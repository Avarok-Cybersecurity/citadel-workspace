/**
 * Where a window's explorer is, and its Back and Forward. It is also the address the file manager
 * below it reads and writes (file-manager-address.ts): opening a folder there is a step here. The
 * lists the file manager does not have (people, spaces) are places too; while one is shown the file
 * manager stays at the last address it was given.
 */
import { useCallback, useMemo, useState } from 'react';
import type { FileManagerAddress } from '@/components/file-manager/file-manager-address';
import { goBack, goForward, goTo, startAt, type PlaceHistory } from '@/lib/explorer/history';
import { placeOfHref, searchOfPlace, type ExplorerPlace } from '@/lib/explorer/place';

export interface ExplorerNav {
  readonly place: ExplorerPlace;
  readonly go: (to: ExplorerPlace) => void;
  /** Null at the end it leads to. */
  readonly back: (() => void) | null;
  readonly forward: (() => void) | null;
  readonly address: FileManagerAddress;
}

interface NavState { readonly history: PlaceHistory; readonly search: string; readonly moves: number }

export function useExplorerNav(start: ExplorerPlace, me: bigint | null, onPlace: (place: ExplorerPlace) => void): ExplorerNav {
  const [at, setAt] = useState<NavState>((): NavState => ({ history: startAt(start), search: searchOfPlace(start) ?? '', moves: 0 }));
  const step: (history: PlaceHistory) => void = useCallback((history: PlaceHistory): void => {
    setAt((was: NavState): NavState => ({ history, search: searchOfPlace(history.here) ?? was.search, moves: was.moves + 1 }));
    onPlace(history.here);
  }, [onPlace]);
  const { history, search, moves } = at;
  const go: (to: ExplorerPlace) => void = useCallback((to: ExplorerPlace): void => step(goTo(history, to)), [step, history]);
  const address: FileManagerAddress = useMemo((): FileManagerAddress => ({
    search, key: `window-${moves}`,
    go: (href: string): void => {
      const to: ExplorerPlace | null = placeOfHref(href, me);
      if (to === null) throw new Error('the file manager moved its window to an address that names no storage');
      go(to);
    },
  }), [search, moves, me, go]);
  return useMemo((): ExplorerNav => ({
    place: history.here, go, address,
    back: history.past.length === 0 ? null : (): void => step(goBack(history)),
    forward: history.future.length === 0 ? null : (): void => step(goForward(history)),
  }), [history, go, address, step]);
}

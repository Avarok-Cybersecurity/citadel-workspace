/**
 * The map's levels for a look that has a map: the tree as the page has it, and what this account
 * left open on its other desktops on this device (read when the map is asked for, and again when
 * this desktop's own windows change). A look with no map asks for nothing.
 */
import { useEffect, useMemo, useState } from 'react';
import { mapLevels, type MapLevel, type MapNode } from '@/lib/desktop/desk-map';
import type { DeskStore } from '@/lib/desktop/desk-store';
import type { DeskWindow, WindowApp } from '@/lib/desktop/window-types';
import { errorLog } from '@/lib/debug-config';

const NONE: readonly MapLevel[] = [];
const NOTHING_OPEN: ReadonlyMap<string, readonly WindowApp[]> = new Map();
const NO_APPS: readonly WindowApp[] = [];

export interface MapAsk { readonly wanted: boolean; readonly nodeId: string; readonly node: (id: string) => MapNode | null; readonly store: DeskStore; readonly account: bigint | null; readonly here: readonly DeskWindow[] }

export function useMapLevels({ wanted, nodeId, node, store, account, here }: MapAsk): readonly MapLevel[] {
  const [elsewhere, setElsewhere] = useState<ReadonlyMap<string, readonly WindowApp[]>>(NOTHING_OPEN);
  useEffect((): (() => void) | undefined => {
    if (!wanted || account === null) return undefined;
    let live: boolean = true;
    store.openOn(account).then((open: ReadonlyMap<string, readonly WindowApp[]>): void => { if (live) setElsewhere(open); })
      .catch((error: unknown): void => errorLog('Desktop', 'what is open on the other desktops could not be read on this device', error));
    return (): void => { live = false; };
  }, [wanted, account, store]);
  return useMemo((): readonly MapLevel[] => {
    if (!wanted) return NONE;
    const mine: WindowApp[] = [...here].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id).map((w: DeskWindow): WindowApp => w.app);
    return mapLevels(nodeId, node, (id: string): readonly WindowApp[] => (id === nodeId ? mine : elsewhere.get(id) ?? NO_APPS));
  }, [wanted, nodeId, node, here, elsewhere]);
}

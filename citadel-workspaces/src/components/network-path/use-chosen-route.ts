/**
 * Whether the person chose the route to this peer for one class, and the way back to automatic, for
 * the chat header and the call window. Asked of the agent when the link comes up (a choice outlives a
 * page and ends with the agent's session), then followed as it changes.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { warnLog } from '@/lib/debug-config';
import { describeFailure } from '@/lib/failure-message';
import { chosenRouteOf, type ChosenRoute } from '@/lib/network-path/chosen-route';
import type { RouteChoiceAgent } from '@/lib/network-path/commands';
import type { TrafficClass } from '@/lib/network-path/model';
import { networkPathStore } from '@/lib/network-path/session-network';
import type { WireSelection } from '@/lib/network-path/wire';
import { sayStillChosen } from './use-path-commands';

export interface ChosenRouteView {
  route: ChosenRoute;
  /** Returns the class to automatic; null while that is on its way. */
  back: (() => void) | null;
}

const throughWiring = async (): Promise<RouteChoiceAgent> => (await import('@/lib/network-path/wiring')).routeChoiceAgent;

export function useChosenRoute(sessionCid: bigint | null, peerCid: bigint, cls: TrafficClass, connected: boolean, agent: () => Promise<RouteChoiceAgent> = throughWiring): ChosenRouteView | null {
  const [busy, setBusy] = useState<boolean>(false);
  const read: () => WireSelection | null = useCallback((): WireSelection | null => networkPathStore.selection(sessionCid, peerCid, cls), [sessionCid, peerCid, cls]);
  const selection: WireSelection | null = useSyncExternalStore((listener: () => void): (() => void) => networkPathStore.subscribe(listener), read, read);
  useEffect(() => {
    if (sessionCid === null || !connected) return undefined;
    let stop: (() => void) | null = null;
    let left: boolean = false;
    agent()
      .then((a: RouteChoiceAgent): void => { if (!left) stop = a.followChoices(sessionCid); })
      .catch((error: unknown): void => { warnLog('NetworkPath', 'the chosen routes could not be followed', error); });
    return (): void => { left = true; stop?.(); };
  }, [sessionCid, connected, agent]);
  const back: () => void = useCallback(function goBack(): void {
    if (sessionCid === null) return;
    setBusy(true);
    agent()
      .then((a: RouteChoiceAgent): Promise<void> => a.send(sessionCid, { kind: 'unpin', peerCid, cls }))
      .catch((error: unknown): void => sayStillChosen(goBack, describeFailure(error, 'The agent did not say why.')))
      .finally((): void => setBusy(false));
  }, [sessionCid, peerCid, cls, agent]);
  return useMemo((): ChosenRouteView | null => {
    const route: ChosenRoute | null = connected ? chosenRouteOf(selection) : null;
    return route === null ? null : { route, back: busy ? null : back };
  }, [selection, connected, busy, back]);
}

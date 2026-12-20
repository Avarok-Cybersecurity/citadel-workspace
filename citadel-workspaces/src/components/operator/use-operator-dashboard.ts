/**
 * The operator dashboard's state: on mount, Probe and then the snapshot; Fetch new on request.
 * Never on a timer (the owner's decision: no polling). The answers become views in
 * lib/operator/operator-state.ts; this hook only asks and keeps them.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { OperatorAsk, OperatorOutcome } from '@/lib/operator/operator-port';
import { probeAdmits, viewOfFetch, viewOfSnapshot, type DashboardView, type FetchView } from '@/lib/operator/operator-state';

export interface OperatorDashboard {
  readonly view: DashboardView;
  readonly fetch: FetchView;
  readonly fetchNew: () => void;
}

const NO_ANSWER: DashboardView = { kind: 'failed', why: 'This device\'s agent did not answer.' };

export function useOperatorDashboard(ask: OperatorAsk, nowMs: () => number): OperatorDashboard {
  const [view, setView] = useState<DashboardView>({ kind: 'checking' });
  const [fetch, setFetch] = useState<FetchView>({ kind: 'idle' });
  const mounted: MutableRefObject<boolean> = useRef<boolean>(true);

  useEffect(() => {
    mounted.current = true;
    const load = async (): Promise<DashboardView> => {
      const probe: OperatorOutcome = await ask('Probe');
      if (!probeAdmits(probe)) return { kind: 'unavailable' };
      return viewOfSnapshot(await ask('Snapshot'));
    };
    load().then(
      (next: DashboardView): void => { if (mounted.current) setView(next); },
      (): void => { if (mounted.current) setView(NO_ANSWER); },
    );
    return (): void => { mounted.current = false; };
  }, [ask]);

  const fetchNew: () => void = useCallback((): void => {
    setFetch({ kind: 'fetching' });
    ask('FetchNew').then(
      (outcome: OperatorOutcome): void => { if (mounted.current) setFetch(viewOfFetch(outcome, nowMs())); },
      (): void => { if (mounted.current) setFetch({ kind: 'failed', why: 'This device\'s agent did not answer.' }); },
    );
  }, [ask, nowMs]);

  return { view, fetch, fetchNew };
}

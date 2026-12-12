/**
 * The asks to install this person made and could answer, as the server lists them: read when the
 * store opens and again after each answer, so a request someone else answered first shows how.
 */
import { useCallback, useEffect, useState } from 'react';
import { listInstallAsks, type InstallAsks } from '@/lib/workspace-service/apps-ask-operations';
import type { AppsFailure, AppsResult, AppsTransport } from '@/lib/workspace-service/apps-operations';

export type AsksState = { kind: 'loading' } | { kind: 'failed'; refusal: AppsFailure } | { kind: 'ready'; asks: InstallAsks };

export interface AsksView {
  state: AsksState;
  reload: () => void;
}

export function useInstallAsks(transport: AppsTransport): AsksView {
  const [state, setState] = useState<AsksState>({ kind: 'loading' });
  const [generation, setGeneration] = useState<number>(0);
  useEffect(() => {
    let live: boolean = true;
    void listInstallAsks(transport).then((r: AppsResult<InstallAsks>): void => {
      if (live) setState(r.ok ? { kind: 'ready', asks: r.value } : { kind: 'failed', refusal: r.refusal });
    });
    return (): void => { live = false; };
  }, [transport, generation]);
  const reload: () => void = useCallback((): void => setGeneration((g: number) => g + 1), []);
  return { state, reload };
}

/** Whether there is anything for the Requests tab to show this person. */
export const hasAsks = (state: AsksState): boolean => state.kind === 'ready' && (state.asks.mine.length > 0 || state.asks.toAnswer.length > 0);

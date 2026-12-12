/**
 * A setup step asked for from Home, answered by whoever owns the dialog: the sidebar's tree owns
 * "new space", its people section owns "invite". One store, as Settings has (settings-request.ts),
 * so Home needs none of their code. A request is held until it is taken: on a phone the sidebar is
 * not mounted until its drawer opens, which the shell does when a request arrives (AppLayout).
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export type SetupRequest = 'space' | 'invite';

export const setupRequest: ValueStore<SetupRequest | null> = createValueStore<SetupRequest | null>('setup-request', null);

export const requestSetup = (step: SetupRequest): void => setupRequest.set(step);

/** Answers each request for `step`, once: now if one is waiting, and whenever one arrives. */
export function useSetupRequest(step: SetupRequest, answer: () => void): void {
  const latest: MutableRefObject<() => void> = useRef(answer);
  latest.current = answer;
  useEffect((): (() => void) => {
    const take = (): void => {
      if (setupRequest.get() !== step) return;
      setupRequest.set(null);
      latest.current();
    };
    take();
    return setupRequest.subscribe(take);
  }, [step]);
}

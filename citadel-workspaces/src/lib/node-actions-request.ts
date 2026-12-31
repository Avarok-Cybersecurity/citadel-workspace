/**
 * What a place's menu offers, asked for from elsewhere: a new place inside it, or its settings. The
 * sidebar owns both dialogs and answers, as it does Home's setup steps (home/setup-requests.ts).
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface NodeActionRequest { readonly action: 'create-inside' | 'settings'; readonly nodeId: string }
const asked: ValueStore<NodeActionRequest | null> = createValueStore<NodeActionRequest | null>('node-action-request', null);
export const askNodeAction = (request: NodeActionRequest): void => asked.set(request);

/** Answers each request once: now if one is waiting, and whenever one arrives. */
export function useNodeActionRequests(answer: (request: NodeActionRequest) => void): void {
  const latest: MutableRefObject<(request: NodeActionRequest) => void> = useRef(answer);
  latest.current = answer;
  useEffect((): (() => void) => {
    const take = (): void => {
      const request: NodeActionRequest | null = asked.get();
      if (request === null) return;
      asked.set(null);
      latest.current(request);
    };
    take();
    return asked.subscribe(take);
  }, []);
}

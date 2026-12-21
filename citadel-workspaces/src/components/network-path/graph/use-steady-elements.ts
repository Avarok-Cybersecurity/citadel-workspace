/**
 * The canvas's elements, each the same object as last render's unless something in it changed.
 *
 * React Flow re-adopts a node it is handed as a new object, and a re-adopted node loses its measured
 * handles until the next measure, so every edge leaves the DOM for a painted frame. The agent sends a
 * snapshot whenever a round trip moves, about once a second on a live call: the graph's lines blinked
 * out once a second. A node equal to the last one is handed back as that very object.
 */
import { useRef, type MutableRefObject } from 'react';
import { dequal } from 'dequal';

export function steadyElements<T extends { id: string }>(last: readonly T[], next: readonly T[]): T[] {
  const byId: Map<string, T> = new Map(last.map((e: T): [string, T] => [e.id, e]));
  return next.map((e: T): T => {
    const prior: T | undefined = byId.get(e.id);
    return prior !== undefined && dequal(prior, e) ? prior : e;
  });
}

export function useSteadyElements<T extends { id: string }>(next: readonly T[]): T[] {
  const last: MutableRefObject<T[]> = useRef<T[]>([]);
  const steady: T[] = steadyElements(last.current, next);
  const unchanged: boolean = steady.length === last.current.length && steady.every((e: T, i: number): boolean => e === last.current[i]);
  if (!unchanged) last.current = steady;
  return last.current;
}

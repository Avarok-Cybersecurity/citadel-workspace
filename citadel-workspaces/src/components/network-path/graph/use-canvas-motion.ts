/**
 * The two moments of motion a path change gets on the canvas: the links the path just left drain
 * for 1.8 s, and the canvas flashes its edge when a snapshot brings news (graph.ts graphNews). Neither happens below
 * the Full motion tier, and choosing another peer or tab is not a switch, so nothing drains then.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';

const DRAIN_MS: number = 1800;
const FLASH_MS: number = 700;

export function useDraining(pathEdges: ReadonlySet<string>, scope: string, failed: (id: string) => boolean, moving: boolean): ReadonlySet<string> {
  const before: MutableRefObject<{ scope: string; edges: ReadonlySet<string> }> = useRef<{ scope: string; edges: ReadonlySet<string> }>({ scope, edges: pathEdges });
  const [draining, setDraining] = useState<ReadonlySet<string>>(new Set());
  useEffect((): (() => void) | undefined => {
    const last: { scope: string; edges: ReadonlySet<string> } = before.current;
    before.current = { scope, edges: pathEdges };
    if (!moving || last.scope !== scope) { setDraining(new Set()); return undefined; }
    const left: string[] = [...last.edges].filter((id: string): boolean => !pathEdges.has(id) && !failed(id));
    if (left.length === 0) return undefined;
    setDraining(new Set(left));
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setDraining(new Set()), DRAIN_MS);
    return (): void => clearTimeout(timer);
  }, [pathEdges, scope, failed, moving]);
  return draining;
}

/** True for a moment after `news` changes (never for the first snapshot). */
export function useFlash(news: string, moving: boolean): boolean {
  const first: MutableRefObject<string> = useRef<string>(news);
  const [on, setOn] = useState<boolean>(false);
  useEffect((): (() => void) | undefined => {
    if (news === first.current || !moving) return undefined;
    setOn(true);
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setOn(false), FLASH_MS);
    return (): void => clearTimeout(timer);
  }, [news, moving]);
  return on;
}

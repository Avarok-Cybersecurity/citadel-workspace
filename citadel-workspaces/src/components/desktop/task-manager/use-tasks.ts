/**
 * What the Task Manager knows now: each round of its sampler as one change, the last minute of it,
 * and what reading and drawing it took. `cost` is the page's time this window used since the round
 * before, which is all of the page's own CPU time that can be known.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { MachineAnswer } from '@/lib/about/watch-machine';
import type { AppUse, AppUses } from '@/lib/citadel-apps/host/app-meters';
import { cpuTogether, memoryTogether } from '@/lib/desktop/task-manager/app-reads';
import { withPoint, type Point } from '@/lib/desktop/task-manager/history';
import { NO_NET, withAnswer, type NetAnswer, type NetNow } from '@/lib/desktop/task-manager/net-reads';
import { pointOf } from '@/lib/desktop/task-manager/pages';
import { sample, type Sampler } from '@/lib/desktop/task-manager/sampler';
import type { Pace } from '@/lib/desktop/task-manager/view-state';
import type { TaskPorts } from './task-ports';

/** What one round asks for. */
export interface Known { readonly machine: MachineAnswer; readonly apps: AppUses; readonly net: NetAnswer }
export interface Tasks {
  /** When the last round was, in wall-clock ms; null before the first. */
  readonly at: number | null;
  readonly known: Partial<Known>;
  readonly net: NetNow;
  readonly history: readonly Point[];
  readonly page: {
    readonly heap: number | null;
    /** The most of it since this window opened. */
    readonly peak: number | null;
    /** In percent of one core; null before the second round. */
    readonly cost: number | null;
  };
}
const NOTHING: Tasks = { at: null, known: {}, net: NO_NET, history: [], page: { heap: null, peak: null, cost: null } };

/** Whose apps are asked about, by the key each is drawn as. */
export interface Watched { readonly account: bigint | null; readonly running: readonly string[] }
export function useTasks(ports: TaskPorts, root: RefObject<HTMLElement>, pace: Pace, watched: Watched): Tasks {
  const began: number = ports.stopwatch();
  const [tasks, setTasks] = useState<Tasks>(NOTHING);
  const spent: MutableRefObject<number> = useRef<number>(0);
  const now: MutableRefObject<Pace> = useRef<Pace>(pace);
  const about: MutableRefObject<Watched> = useRef<Watched>(watched);
  about.current = watched;
  const sampler: MutableRefObject<Sampler | null> = useRef<Sampler | null>(null);
  // From the start of a drawing to where its page is written: everything under this window.
  useLayoutEffect((): void => { spent.current += ports.stopwatch() - began; });

  useEffect((): (() => void) | undefined => {
    const element: HTMLElement | null = root.current;
    if (element === null) return undefined;
    let last: number | null = null;
    let installs: readonly string[] = [];
    const apps = async (): Promise<AppUses> => {
      const uses: AppUses = await ports.apps(about.current.running);
      installs = [...new Set([...uses.values()].map((u: AppUse): string => u.installId))];
      return uses;
    };
    sampler.current = sample<Known>({
      ports, sources: { machine: ports.machine, apps, net: (): Promise<NetAnswer> => ports.net(about.current.account, installs) }, shown: ports.shown(element), pace: (): Pace => now.current,
      say: (at: number, known: Partial<Known>): void => {
        const from: number = ports.stopwatch();
        const heap: number | null = ports.heap();
        const cost: number | null = last === null || from <= last ? null : (spent.current / (from - last)) * 100;
        [spent.current, last] = [0, from];
        setTasks((was: Tasks): Tasks => {
          const net: NetNow = withAnswer(was.net, known.net ?? null);
          return {
            at, known, net, history: withPoint(was.history, pointOf(at, { machine: known.machine ?? { kind: 'asking' }, memory: memoryTogether(known.apps ?? null, heap), cpu: cpuTogether(known.apps ?? null, cost), net })),
            page: { heap, peak: heap === null ? was.page.peak : Math.max(heap, was.page.peak ?? 0), cost },
          };
        });
        spent.current += ports.stopwatch() - from;
      },
    });
    return (): void => { sampler.current?.stop(); sampler.current = null; };
  }, [ports, root]);
  useEffect((): void => { if (now.current !== pace) { now.current = pace; sampler.current?.changed(); } }, [pace]);
  return tasks;
}

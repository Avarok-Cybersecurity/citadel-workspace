/**
 * The workspace's TURN servers as the server holds them: listed on mount, and after each change the
 * row the server answered with. Nothing is shown as saved, enabled or deleted until the server says.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { describeFailure } from '@/lib/failure-message';
import type { TurnServerInput, TurnServersApi, TurnServerView, TurnTestResult, TurnTestTarget } from '@/lib/turn-servers/types';

export interface TurnServersState {
  /** undefined until the server answers. */
  servers: TurnServerView[] | undefined;
  problem: string | null;
  /** Reads the list again, for the way out of a failed read. */
  reload: () => Promise<void>;
  /** Ids with a change on its way. */
  busy: ReadonlySet<string>;
  create: (input: TurnServerInput) => Promise<TurnServerView>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  test: (target: TurnTestTarget) => Promise<TurnTestResult>;
}

export function useTurnServers(api: TurnServersApi): TurnServersState {
  const [servers, setServers] = useState<TurnServerView[] | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  // Each read carries its generation, so an answer that arrives after unmount or a newer read is dropped.
  const generation = useRef<number>(0);
  const reload: TurnServersState['reload'] = useCallback(async (): Promise<void> => {
    const mine: number = ++generation.current;
    setProblem(null);
    try {
      const list: TurnServerView[] = await api.list();
      if (mine === generation.current) setServers(list);
    } catch (error: unknown) {
      if (mine === generation.current) setProblem(describeFailure(error, "This workspace's TURN servers could not be read."));
    }
  }, [api]);
  useEffect((): (() => void) => {
    void reload();
    return (): void => { generation.current += 1; };
  }, [reload]);

  const mark = (id: string, on: boolean): void => setBusy((b: ReadonlySet<string>): ReadonlySet<string> => {
    const next: Set<string> = new Set(b);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const replace = (row: TurnServerView): void =>
    setServers((list: TurnServerView[] | undefined): TurnServerView[] => (list ?? []).map((s: TurnServerView): TurnServerView => (s.id === row.id ? row : s)));

  const create: TurnServersState['create'] = useCallback(async (input: TurnServerInput): Promise<TurnServerView> => {
    const row: TurnServerView = await api.create(input);
    setServers((list: TurnServerView[] | undefined): TurnServerView[] => [...(list ?? []), row]);
    return row;
  }, [api]);

  const setEnabled: TurnServersState['setEnabled'] = useCallback(async (id: string, enabled: boolean): Promise<void> => {
    mark(id, true);
    try { replace(await api.setEnabled(id, enabled)); } finally { mark(id, false); }
  }, [api]);

  const remove: TurnServersState['remove'] = useCallback(async (id: string): Promise<void> => {
    mark(id, true);
    try {
      await api.remove(id);
      setServers((list: TurnServerView[] | undefined): TurnServerView[] => (list ?? []).filter((s: TurnServerView): boolean => s.id !== id));
    } finally { mark(id, false); }
  }, [api]);

  const test: TurnServersState['test'] = useCallback((target: TurnTestTarget): Promise<TurnTestResult> => api.test(target), [api]);

  return { servers, problem, reload, busy, create, setEnabled, remove, test };
}

/**
 * The workspace's TURN servers as the server holds them: listed on mount, and after each change
 * the whole list the server answered with. Nothing is shown as saved, enabled or deleted until
 * the server says.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { describeFailure } from '@/lib/failure-message';
import { enabledDraft } from '@/lib/turn-servers/draft';
import type { TurnServersApi } from '@/lib/turn-servers/types';

export interface TurnServersState {
  /** undefined until the server answers. */
  servers: WorkspaceTurnServer[] | undefined;
  problem: string | null;
  /** Reads the list again, for the way out of a failed read. */
  reload: () => Promise<void>;
  /** Ids with a change on its way. */
  busy: ReadonlySet<string>;
  /** Resolves with the server the add created, found as the id the new list holds that the last did not. */
  add: (draft: WorkspaceTurnServerDraft) => Promise<WorkspaceTurnServer | null>;
  /** An Update with new credentials, for a server whose pair must be rotated or re-entered. */
  replaceCredentials: (id: string, draft: WorkspaceTurnServerDraft) => Promise<void>;
  setEnabled: (server: WorkspaceTurnServer, enabled: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export function useTurnServers(api: TurnServersApi): TurnServersState {
  const [servers, setServers] = useState<WorkspaceTurnServer[] | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // Each read carries its generation, so an answer that arrives after unmount or a newer read is dropped.
  const generation: MutableRefObject<number> = useRef<number>(0);

  const reload: TurnServersState['reload'] = useCallback(async (): Promise<void> => {
    const mine: number = ++generation.current;
    setProblem(null);
    try {
      const list: WorkspaceTurnServer[] = await api.list();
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
  /** Runs one change for `id`, marked busy meanwhile, and shows the list it answers with. */
  const change: (id: string, run: () => Promise<WorkspaceTurnServer[]>) => Promise<void> = useCallback(async (id: string, run: () => Promise<WorkspaceTurnServer[]>): Promise<void> => {
    mark(id, true);
    try { setServers(await run()); } finally { mark(id, false); }
  }, []);

  const shown: MutableRefObject<WorkspaceTurnServer[] | undefined> = useRef<WorkspaceTurnServer[] | undefined>(servers);
  shown.current = servers;
  const add: TurnServersState['add'] = useCallback(async (draft: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer | null> => {
    const before: ReadonlySet<string> = new Set((shown.current ?? []).map((s: WorkspaceTurnServer): string => s.id));
    const list: WorkspaceTurnServer[] = await api.add(draft);
    setServers(list);
    return list.find((s: WorkspaceTurnServer): boolean => !before.has(s.id)) ?? null;
  }, [api]);
  const replaceCredentials: TurnServersState['replaceCredentials'] = useCallback((id: string, draft: WorkspaceTurnServerDraft): Promise<void> =>
    change(id, (): Promise<WorkspaceTurnServer[]> => api.update(id, draft)), [api, change]);
  const setEnabled: TurnServersState['setEnabled'] = useCallback((server: WorkspaceTurnServer, enabled: boolean): Promise<void> =>
    change(server.id, (): Promise<WorkspaceTurnServer[]> => api.update(server.id, enabledDraft(server, enabled))), [api, change]);
  const remove: TurnServersState['remove'] = useCallback((id: string): Promise<void> =>
    change(id, (): Promise<WorkspaceTurnServer[]> => api.remove(id)), [api, change]);

  return { servers, problem, reload, busy, add, replaceCredentials, setEnabled, remove };
}

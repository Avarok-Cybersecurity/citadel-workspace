/** The Task Manager's ports on a workspace page. */
import { useCallback, useMemo } from 'react';
import { PAGE_ABOUT_PORTS, sendToAgent } from '@/components/about/about-ports';
import { agentCapabilities, type AgentOffers } from '@/lib/agent-conversations/capabilities';
import { useServerRevfsTree } from '@/hooks/useServerRevfsTree';
import type { UseServerRevfsTreeResult } from '@/hooks/useRevfsTree-types';
import { MACHINE_ANSWERS_WITHIN_MS } from '@/lib/about/machine-ask';
import { askMachine, type MachineAnswer } from '@/lib/about/watch-machine';
import type { NameOf } from '@/lib/desktop/task-manager/hosts';
import { rosterDisplayName } from '@/lib/roster-display-name';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { askNet, netAsker, type NetPorts } from '@/lib/desktop/task-manager/net-ask';
import type { NetAnswer } from '@/lib/desktop/task-manager/net-reads';
import type { StorageNow } from '@/lib/desktop/task-manager/pages';
import type { AppUses } from '@/lib/citadel-apps/host/app-meters';
import { pageAppMeters } from '@/lib/citadel-apps/runtime/page-app-meters';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { findNode } from '@/lib/revfs/tree-operations';
import { storageOf } from '../use-desk-folder';
import type { StorageHere } from '@/lib/desktop/desk-files';
import { deskClock } from '../page-clock';
import type { StorageRead, TaskPorts } from './task-ports';

function usePageStorage(account: bigint | null): StorageRead {
  const files: UseServerRevfsTreeResult = useServerRevfsTree(account);
  const { tree, storageUsed, storageQuota, storageOffer, error } = files;
  const now: StorageNow = useMemo((): StorageNow => {
    if (error === null && (storageOffer.kind === 'checking' || (storageOffer.kind !== 'refused' && tree === null))) return { kind: 'waiting' };
    const here: StorageHere = storageOf({ storageOffer, error, tree }, '/');
    return here.kind === 'off' ? { kind: 'unmeasured', why: here.why } : { kind: 'is', used: storageUsed, limit: storageQuota };
  }, [tree, storageUsed, storageQuota, storageOffer, error]);
  const sizeOf: StorageRead['sizeOf'] = useCallback((path: string): number | null => (tree === null ? null : findNode(tree, path)?.fileMetadata?.fileSize ?? null), [tree]);
  return useMemo((): StorageRead => ({ now, sizeOf }), [now, sizeOf]);
}

/** Only who is in a list of members this page was given: anybody else is not named. */
function usePageNames(): NameOf {
  const { state } = useWorkspace();
  return useCallback((username: string): string | null => rosterDisplayName(state.members, username) ?? (Object.values(state.members).some((m: WorkspaceMember): boolean => m.username === username || m.id === username) ? username : null), [state.members]);
}

/** Chromium's alone, and not in TypeScript's DOM library. */
function heap(): number | null {
  const used: unknown = (performance as { readonly memory?: { readonly usedJSHeapSize?: unknown } }).memory?.usedJSHeapSize;
  return typeof used === 'number' && used > 0 ? used : null;
}

const NET: NetPorts = {
  serves: (): Promise<boolean> => agentCapabilities().then((offers: AgentOffers): boolean => offers.servesApps), now: deskClock.now,
  ask: netAsker({ send: sendToAgent, timeoutMs: MACHINE_ANSWERS_WITHIN_MS, newRequestId: (): string => crypto.randomUUID() }),
};

export const PAGE_TASK_PORTS: TaskPorts = {
  now: deskClock.now, after: deskClock.after, shown: PAGE_ABOUT_PORTS.shown, stopwatch: (): number => performance.now(), heap,
  // The page's own agent never reads a computer, whatever it was asked: that is not an old one.
  machine: (): Promise<MachineAnswer> => (agentMode.get() === 'worker' ? Promise.resolve({ kind: 'missing', why: 'in-page' }) : askMachine(PAGE_ABOUT_PORTS.machine)),
  apps: (keys: readonly string[]): Promise<AppUses> => pageAppMeters.read(keys),
  stopWork: (key: string, hosts: readonly string[]): void => pageAppMeters.stopWork(key, hosts),
  useNames: usePageNames,
  net: (account: bigint | null, installs: readonly string[]): Promise<NetAnswer> => (agentMode.get() === 'worker' ? Promise.resolve({ kind: 'missing', why: 'in-page' }) : askNet(NET, account, installs)),
  useStorage: usePageStorage,
};

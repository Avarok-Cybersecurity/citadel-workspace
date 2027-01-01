/**
 * A node pane's tabs: the list derived from the node and the workspace (lib/node-tabs/tab-list),
 * which one is open, who may change them, and the edits, each written to the server and shown
 * only once the server's answer (the node or workspace it broadcasts) has replaced the state the
 * list is derived from. Nothing is applied optimistically: a refused edit leaves the row as it was
 * and says why.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { usePermission } from '@/hooks/use-permission';
import { permits } from '@/hooks/use-permission-result';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { toast } from '@/hooks/use-toast';
import type { MetadataSource } from '@/lib/workspace-metadata/metadata-document';
import { DESKTOP_TAB, appIdsOf, deriveTabList, storedTabs, type NodeTabKey, type TabList } from '@/lib/node-tabs/tab-list';
import { APP_TABS_KEY, DEFAULT_APP_TABS_KEY } from '@/lib/node-tabs/tab-keys';
import { appendTab, moveTab, removeTab, type TabEdit } from '@/lib/node-tabs/tab-edits';
import { chooseOpenTab, deepLinkedTab, rememberTab, rememberedTab, TAB_ASKED_EVENT, type TabAsked } from '@/lib/node-tabs/tab-memory';
import { useEventListener } from '@/hooks/use-event-listener';
import { shownTabs, type InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { splitHidden, type AppTab, type SplitTabs } from '@/lib/node-tabs/hidden-tabs';
import { useHiddenTabKeys, type HiddenTabKeys } from './use-hidden-tabs';
import { useDesktopTab, type DesktopTab } from './use-desktop-tab';
import type { NodeTab } from '@/lib/node-tabs/tab-list';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';
import type { TabState } from '@/lib/chat/tab-memory/tab-memory-rules';
import { errorLog } from '@/lib/debug-config';

/** Where tab edits are written: `WorkspaceService` in the app. */
export interface NodeTabsWriter {
  writeNodeTabs: (nodeId: string, appIds: readonly string[] | null) => Promise<void>;
  setDefaultAppTabs: (appIds: readonly string[]) => Promise<void>;
}

export type TabChange = { kind: 'left' | 'right' | 'remove' | 'add'; appId: string } | { kind: 'follow-default' } | { kind: 'use-everywhere' };

export interface NodeTabsModel {
  /** The stored tabs, which every edit starts from. */
  readonly list: TabList;
  /** What the row shows: `list` without the app tabs whose app is not here (installed-tabs.ts) or that this person hid, then their Desktop tab while they have it open. */
  readonly tabs: readonly NodeTab[];
  /** The app tabs this person hid here, for themselves only (hidden-tabs.ts): each can be shown again. */
  readonly hidden: readonly AppTab[];
  readonly hide: (tab: AppTab) => void;
  readonly show: (tab: AppTab) => void;
  /** This person's Desktop tab here: what "+" opens, for themselves only. */
  readonly desktop: { readonly open: boolean; readonly show: () => void; readonly close: () => void };
  readonly active: NodeTabKey;
  readonly select: (key: NodeTabKey) => void;
  /** May add, remove and reorder this node's app tabs (`UpdateNodeSettings`). */
  readonly canConfigure: boolean;
  /** May set the workspace's default tabs (`EditWorkspaceConfig`). */
  readonly canSetDefault: boolean;
  /** An edit is on its way to the server. */
  readonly busy: boolean;
  readonly change: (change: TabChange) => Promise<boolean>;
}

interface UseNodeTabsInput {
  nodeId: string;
  chatEnabled: boolean;
  nodeMetadata: MetadataSource;
  workspaceMetadata: MetadataSource;
  /** The installs that reach this person here: an app tab shows only while its app does. */
  here: InstallsHere;
  writer: NodeTabsWriter;
  /** Where the account keeps, on this device, the tab this pane was left on; null keeps it for this window only. */
  memory: TabMemoryPort | null;
}

function editFor(change: TabChange, appIds: readonly string[]): TabEdit {
  switch (change.kind) {
    case 'left': return moveTab(appIds, change.appId, -1);
    case 'right': return moveTab(appIds, change.appId, 1);
    case 'remove': return removeTab(appIds, change.appId);
    case 'add': return appendTab(appIds, change.appId);
    case 'follow-default': case 'use-everywhere': return { ok: true, appIds };
  }
}

export function useNodeTabs({ nodeId, chatEnabled, nodeMetadata, workspaceMetadata, here, writer, memory }: UseNodeTabsInput): NodeTabsModel {
  const list: TabList = useMemo((): TabList => deriveTabList({
    chatEnabled,
    node: storedTabs(nodeMetadata, APP_TABS_KEY),
    workspace: storedTabs(workspaceMetadata, DEFAULT_APP_TABS_KEY),
  }), [chatEnabled, nodeMetadata, workspaceMetadata]);

  const hiddenKeys: HiddenTabKeys = useHiddenTabKeys(memory);
  const split: SplitTabs = useMemo((): SplitTabs => splitHidden(shownTabs(list.tabs, here), hiddenKeys.keys), [list, here, hiddenKeys.keys]);
  const desktopTab: DesktopTab = useDesktopTab(memory);
  const tabs: readonly NodeTab[] = useMemo((): readonly NodeTab[] => (desktopTab.open ? [...split.shown, DESKTOP_TAB] : split.shown), [split.shown, desktopTab.open]);
  const hideKey: (key: string) => void = hiddenKeys.hide;
  const showKey: (key: string) => void = hiddenKeys.show;
  const hide: (tab: AppTab) => void = useCallback((tab: AppTab): void => hideKey(tab.key), [hideKey]);
  const show: (tab: AppTab) => void = useCallback((tab: AppTab): void => showKey(tab.key), [showKey]);

  // What the reader asked for; the open tab is the first of these still shown, so a tab not loaded
  // yet opens once it does, and a removed one, or one whose app was uninstalled, falls back to the
  // page -- and comes back if its app is installed again while the reader is still here.
  const [wanted, setWanted] = useState<string | null>((): string | null => deepLinkedTab(nodeId) ?? rememberedTab(nodeId));
  const active: NodeTabKey = chooseOpenTab(tabs, [wanted]);
  const select: (key: NodeTabKey) => void = useCallback((key: NodeTabKey): void => {
    setWanted(key);
    rememberTab(nodeId, key);
    memory?.change({ kind: 'activate', id: key }).catch((error: unknown): void => errorLog('NodeTabs', 'the open tab was not kept on this device', error));
  }, [nodeId, memory]);
  // A window with nothing of its own for this node (a new window, the installed app, a sign-in)
  // opens on the tab the account last left it on here; a choice made meanwhile wins.
  const memoryKey: string | null = memory?.key ?? null;
  // Read once per node and account: `memory` is rebuilt with the same key on re-render.
  const memoryRef: MutableRefObject<TabMemoryPort | null> = useRef<TabMemoryPort | null>(memory);
  memoryRef.current = memory;
  useEffect((): (() => void) | undefined => {
    const port: TabMemoryPort | null = memoryRef.current;
    if (memoryKey === null || port === null || deepLinkedTab(nodeId) !== null || rememberedTab(nodeId) !== null) return undefined;
    let live: boolean = true;
    port.load().then((kept: TabState): void => {
      if (live && kept.active !== null) setWanted((now: string | null): string | null => now ?? kept.active);
    }).catch((error: unknown): void => errorLog('NodeTabs', 'the tab kept on this device could not be read', error));
    return (): void => { live = false; };
  }, [nodeId, memoryKey]);
  // Asked for from outside the pane (askForTab): Home's catch-up strip opens a space's Calendar.
  useEventListener<TabAsked>(TAB_ASKED_EVENT, (asked: TabAsked): void => { if (asked.nodeId === nodeId) setWanted(asked.tab); });

  const openDesktopTab: () => void = desktopTab.show;
  const closeDesktopTab: () => void = desktopTab.close;
  const desktop: NodeTabsModel['desktop'] = useMemo((): NodeTabsModel['desktop'] => ({
    open: desktopTab.open,
    show: (): void => { openDesktopTab(); setWanted(DESKTOP_TAB.key); rememberTab(nodeId, DESKTOP_TAB.key); },
    // The page opens in its place, as for any tab that is no longer in the row (chooseOpenTab).
    close: closeDesktopTab,
  }), [desktopTab.open, openDesktopTab, closeDesktopTab, nodeId]);

  const configure: ReturnType<typeof usePermission> = usePermission(nodeId, 'UpdateNodeSettings');
  const setDefault: ReturnType<typeof usePermission> = usePermission(WORKSPACE_ROOT_ID, 'EditWorkspaceConfig');
  const [busy, setBusy] = useState<boolean>(false);

  const change: (requested: TabChange) => Promise<boolean> = useCallback(async (requested: TabChange): Promise<boolean> => {
    const current: string[] = appIdsOf(list);
    const edit: TabEdit = editFor(requested, current);
    if (!edit.ok) {
      toast({ title: 'The tabs were not changed', description: edit.why, variant: 'destructive' });
      return false;
    }
    setBusy(true);
    try {
      if (requested.kind === 'use-everywhere') await writer.setDefaultAppTabs(edit.appIds);
      else await writer.writeNodeTabs(nodeId, requested.kind === 'follow-default' ? null : edit.appIds);
      if (requested.kind === 'add') select(`app:${requested.appId}`);
      return true;
    } catch (error: unknown) {
      toast({ title: 'The tabs were not changed', description: error instanceof Error ? error.message : String(error), variant: 'destructive' });
      return false;
    } finally {
      setBusy(false);
    }
  }, [list, writer, nodeId, select]);

  return { list, tabs, hidden: split.hidden, hide, show, desktop, active, select, canConfigure: permits(configure), canSetDefault: permits(setDefault), busy, change };
}

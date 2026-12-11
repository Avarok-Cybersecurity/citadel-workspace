/**
 * What search looks through and what choosing a result does. Everything here is something the app
 * already holds or already knows how to open: the tree, the roster, this device's files, and the
 * same openers the sidebar and the menus use.
 */
import { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useRegisteredPeers } from '@/hooks/use-registered-peers';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { useMemberChatOpener, type MemberChatOpener } from '@/components/layout/sidebar/use-member-chat-opener';
import { useDownloadedFiles } from '@/components/layout/sidebar/use-downloaded-files';
import type { FileDetails } from '@/components/layout/sidebar/file-details';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { fileManagerHref } from '@/lib/file-manager-location';
import { openAppsModal } from '@/lib/citadel-apps/apps-modal-store';
import { requestSettings } from '@/lib/settings-request';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { findEverything, type Found, type FoundGroup, type SearchSources } from '@/lib/search/find-everything';
import type { WorkspaceMember } from '@/types/workspace-entities';

export interface Search {
  find: (query: string) => FoundGroup[];
  pick: (found: Found) => void;
  /** A file chosen from the results, shown in the same dialog the sidebar opens; null for none. */
  file: FileDetails | null;
  closeFile: () => void;
}

export function useSearch(): Search {
  const { state } = useWorkspace();
  const { search } = useLocation();
  const { registeredPeers } = useRegisteredPeers();
  const files: FileDetails[] = useDownloadedFiles();
  const select: SelectNode = useSelectNode();
  const navigate: GuardedNavigate = useGuardedNavigate();
  const openChat: MemberChatOpener = useMemberChatOpener(state.currentUser?.username, registeredPeers);
  const [file, setFile] = useState<FileDetails | null>(null);

  const sources: SearchSources = useMemo((): SearchSources => ({
    nodes: state.nodes,
    // The workspace's own record, as a place to search from; its name is the first step of every path.
    root: state.workspace === undefined || state.workspace === null ? null
      : (state.nodes[WORKSPACE_ROOT_ID] ?? ({ id: WORKSPACE_ROOT_ID, parent_id: null, name: state.workspace.name } as DomainNode)),
    members: Object.values(state.members),
    files,
  }), [state.nodes, state.workspace, state.members, files]);

  const find: (query: string) => FoundGroup[] = useCallback((query: string): FoundGroup[] => findEverything(query, sources), [sources]);

  const pick = (found: Found): void => {
    if (found.kind === 'space') { void select(found.id); return; }
    if (found.kind === 'person') {
      const member: WorkspaceMember | undefined = sources.members.find((m: WorkspaceMember): boolean => m.username === found.username);
      if (member !== undefined) openChat(member)?.();
      return;
    }
    if (found.kind === 'file') { setFile(files.find((f: FileDetails): boolean => f.id === found.id) ?? null); return; }
    if (found.id === 'home') void select(WORKSPACE_ROOT_ID);
    else if (found.id === 'files') void navigate(fileManagerHref(search, { storage: { kind: 'server' }, path: '/', item: null, via: null }));
    else if (found.id === 'messages') void navigate('/messages');
    else if (found.id === 'settings') requestSettings('general');
    else openAppsModal({ kind: 'browse' });
  };

  return { find, pick, file, closeFile: (): void => setFile(null) };
}

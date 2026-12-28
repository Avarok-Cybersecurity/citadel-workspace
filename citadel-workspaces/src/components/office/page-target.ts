/**
 * Where the page on screen is kept: its node, or, for the workspace home, the page the server
 * stores for the workspace itself (lib/home/stored-home.ts). Without one there is nothing to save
 * to, and `reason` says why.
 */
import { useSyncExternalStore } from 'react';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import type { StoredHome } from '@/lib/home/stored-home';
import { storedHome } from '@/lib/home/stored-home-device';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

export type PageTarget =
  /** `page` is null while a node is not in hand yet. */
  | { readonly kind: 'stored'; readonly nodeId: string; readonly page: DomainNode | null }
  /** `reading`: its stored words are on their way, so nothing else is shown for them. */
  | { readonly kind: 'none'; readonly reason: string; readonly reading: boolean };

const OPENING: string = 'The workspace is still opening. Try again in a moment.';

export function homeTarget(home: StoredHome): PageTarget {
  switch (home.kind) {
    case 'read': return { kind: 'stored', nodeId: WORKSPACE_ROOT_ID, page: home.node };
    case 'asking': return { kind: 'none', reason: OPENING, reading: false };
    case 'reading': return { kind: 'none', reason: OPENING, reading: true };
    case 'unread': return { kind: 'none', reason: 'The home page could not be read, so it cannot be edited now. Reload to try again.', reading: false };
    case 'unsupported': return { kind: 'none', reason: "This workspace's server cannot store a home page yet. Ask whoever runs it to update the server.", reading: false };
  }
}

export function usePageTarget(nodeId: string | undefined, node: DomainNode | null): PageTarget {
  const home: StoredHome = useSyncExternalStore(storedHome.subscribe, storedHome.get);
  return nodeId === undefined ? homeTarget(home) : { kind: 'stored', nodeId, page: node };
}

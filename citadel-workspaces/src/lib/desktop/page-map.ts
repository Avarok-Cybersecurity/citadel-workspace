/**
 * The places of the organisation, read from the page's tree. The server never sends the workspace
 * as a node of it, so the workspace's own record stands at the top, with the places that are
 * directly in it. Pure.
 */
import { levelLabel } from '@/components/layout/sidebar/FocusedTree/level-labels';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { withWorkspaceRoot, type PageNode } from '@/lib/citadel-apps/runtime/nodes-port';
import { getEntityMetadata } from '@/lib/entity-type-registry';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { MapNode } from './desk-map';

/** `workspaceName` is null until the workspace's record has arrived: nothing stands at the top until then. */
export function mapOf(nodes: Readonly<Record<string, DomainNode>>, workspaceName: string | null): (id: string) => MapNode | null {
  const places: Readonly<Record<string, PageNode>> = workspaceName === null ? nodes : withWorkspaceRoot(nodes, workspaceName);
  const top: string | null = places[WORKSPACE_ROOT_ID] === undefined ? null : WORKSPACE_ROOT_ID;
  return (id: string): MapNode | null => {
    const place: PageNode | undefined = places[id];
    if (place === undefined) return null;
    const stored: DomainNode | undefined = nodes[id];
    return {
      id, name: place.name, children: place.children,
      kind: stored === undefined ? getEntityMetadata('Workspace').label : levelLabel(stored),
      parent: id === top ? null : place.parent_id ?? top,
    };
  };
}

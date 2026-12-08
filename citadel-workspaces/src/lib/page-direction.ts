/**
 * Which way a move between two node pages goes in the hierarchy, so the new
 * page can enter from that side: into a descendant is DOWN (the page comes in
 * from the right, as a deeper level does on a phone), to an ancestor is UP (it
 * comes in from the left, the way back). Anything else -- a sibling, a cousin,
 * a page in another branch -- is ACROSS: there is no deeper or shallower to
 * show, and a slide in either direction would claim one, so it cross-fades.
 *
 * The workspace root (WORKSPACE_ROOT_ID) is above every node, stored or not:
 * top-level spaces have no parent_id, but the root row still sits over them.
 *
 * Pure: the nodes are passed in.
 */
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { ancestorIdsOf } from '@/components/layout/sidebar/tree-node-utils';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

export type PageDirection = 'down' | 'up' | 'across' | 'none';

function lineage(nodes: Readonly<Record<string, DomainNode>>, id: string): string[] {
  if (id === WORKSPACE_ROOT_ID) return [];
  const above: string[] = ancestorIdsOf(nodes, id);
  return above.includes(WORKSPACE_ROOT_ID) ? above : [...above, WORKSPACE_ROOT_ID];
}

/** The move from page `from` to page `to`; `none` when there was no page before or it is the same one. */
export function pageDirection(nodes: Readonly<Record<string, DomainNode>>, from: string | null, to: string | null): PageDirection {
  if (from === null || to === null || from === to) return 'none';
  if (lineage(nodes, to).includes(from)) return 'down';
  if (lineage(nodes, from).includes(to)) return 'up';
  return 'across';
}

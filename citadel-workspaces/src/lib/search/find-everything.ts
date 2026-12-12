/**
 * One search over what the app already holds: the spaces of the tree, the workspace's members, the
 * files on this device, and the things there are to do. It asks nobody: the caller hands over what
 * it has. Messages are not searched yet, so there is no group for them.
 *
 * Matching is the tree filter's (fold-for-search): case and accents are ignored.
 */
import { foldForSearch, searchMatcher } from '@/lib/fold-for-search';
import { searchResults, type SearchResult } from '@/components/layout/sidebar/focused-search';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import type { FileDetails } from '@/components/layout/sidebar/file-details';
import type { WorkspaceMember } from '@/types/workspace-entities';

export type SearchActionId = 'home' | 'files' | 'messages' | 'settings' | 'apps';

/** What there is to do from anywhere; each is something the app already has a way to open. */
export const SEARCH_ACTIONS: readonly { id: SearchActionId; title: string }[] = [
  { id: 'home', title: 'Go to Home' },
  { id: 'files', title: 'Open files' },
  { id: 'messages', title: 'Open messages' },
  { id: 'settings', title: 'Open settings' },
  { id: 'apps', title: 'Browse apps' },
];

export type Found =
  | { kind: 'space'; id: string; title: string; context: string }
  | { kind: 'person'; username: string; title: string; context: string }
  | { kind: 'file'; id: string; title: string; context: string }
  | { kind: 'action'; id: SearchActionId; title: string; context: string };

export interface FoundGroup {
  heading: 'Spaces' | 'People' | 'Files' | 'Actions';
  rows: Found[];
}

export interface SearchSources {
  nodes: Readonly<Record<string, DomainNode>>;
  /** The workspace itself; null until its record has arrived, and then no space is found. */
  root: DomainNode | null;
  members: readonly WorkspaceMember[];
  files: readonly FileDetails[];
}

/** Rows of one kind shown at once: enough to choose from, few enough to read. */
export const FOUND_PER_GROUP: number = 6;

/** 0 where the title starts with what was typed, 1 where one of its words does, 2 where it is only inside one. */
function closeness(title: string, folded: string): number {
  const name: string = foldForSearch(title);
  if (name.startsWith(folded)) return 0;
  return name.split(/[^\p{L}\p{N}]+/u).some((word: string): boolean => word.startsWith(folded)) ? 1 : 2;
}

/** The closest first; the order the source gave is kept among equals (the sort is stable). */
function ranked(rows: Found[], query: string): Found[] {
  const folded: string = foldForSearch(query.trim());
  return [...rows].sort((a: Found, b: Found): number => closeness(a.title, folded) - closeness(b.title, folded));
}

const actionRows = (keep: (title: string) => boolean): Found[] =>
  SEARCH_ACTIONS.filter((a): boolean => keep(a.title)).map((a): Found => ({ kind: 'action', id: a.id, title: a.title, context: '' }));

export function findEverything(query: string, sources: SearchSources): FoundGroup[] {
  // Nothing typed: what there is to do. Nothing is "recent" or "suggested" that the app does not know.
  if (!query.trim()) return [{ heading: 'Actions', rows: actionRows((): boolean => true) }];
  const matches: (haystack: string) => boolean = searchMatcher(query);
  const spaces: Found[] = sources.root === null ? [] : searchResults(sources.nodes, sources.root, query)
    .map((r: SearchResult): Found => ({ kind: 'space', id: r.node.id, title: r.node.name, context: r.path.join(' › ') }));
  const people: Found[] = sources.members
    .filter((m: WorkspaceMember): boolean => matches(m.displayName ?? '') || matches(m.username))
    .map((m: WorkspaceMember): Found => ({ kind: 'person', username: m.username, title: m.displayName || m.username, context: m.title || `@${m.username}` }));
  const files: Found[] = sources.files
    .filter((f: FileDetails): boolean => matches(f.name))
    .map((f: FileDetails): Found => ({ kind: 'file', id: f.id, title: f.name, context: f.provenance }));
  const groups: FoundGroup[] = [
    { heading: 'Spaces', rows: spaces }, { heading: 'People', rows: people },
    { heading: 'Files', rows: files }, { heading: 'Actions', rows: actionRows(matches) },
  ];
  return groups
    .filter((group: FoundGroup): boolean => group.rows.length > 0)
    .map((group: FoundGroup): FoundGroup => ({ heading: group.heading, rows: ranked(group.rows, query).slice(0, FOUND_PER_GROUP) }));
}

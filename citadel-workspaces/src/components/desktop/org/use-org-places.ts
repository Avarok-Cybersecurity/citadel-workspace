/** The organisation as this person has it: its tree from the page, what is unfolded, where all of it stands, and what they have on each place. */
import { useCallback, useMemo, useState } from 'react';
import { ancestorsIn, firstOpen, layOut, orgTree, rootOf, type OrgLayout, type OrgPlace, type OrgTree } from '@/lib/desktop/org-layout';
import { foldForSearch } from '@/lib/desktop/org-search';
import type { MapNode } from '@/lib/desktop/desk-map';

export interface OrgPlaces {
  readonly tree: OrgTree;
  readonly layout: OrgLayout;
  readonly open: ReadonlySet<string>;
  readonly fold: (id: string) => void;
  readonly unfold: (id: string) => void;
  /** null while nothing is searched for. */
  readonly matches: ReadonlySet<string> | null;
}
export type OrgFilter = 'open' | 'saved' | null;

export function useOrgPlaces({ here, node, phone, query, among }: { here: string; node: (id: string) => MapNode | null; phone: boolean; query: string; /** Only these, when a filter is on. */ among: ReadonlySet<string> | null }): OrgPlaces {
  const tree: OrgTree = useMemo((): OrgTree => orgTree(rootOf(here, node), node), [here, node]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>((): ReadonlySet<string> => firstOpen(tree, here));
  const matches: ReadonlySet<string> | null = useMemo((): ReadonlySet<string> | null => foldForSearch(tree, query, among), [tree, query, among]);
  // What is found is brought into sight; the folds the person chose come back with the search cleared.
  const open: ReadonlySet<string> = useMemo((): ReadonlySet<string> => (matches === null ? chosen : new Set([...chosen, ...[...matches].flatMap((id: string): string[] => ancestorsIn(tree, id))])), [chosen, matches, tree]);
  const layout: OrgLayout = useMemo((): OrgLayout => layOut(tree, open, phone), [tree, open, phone]);
  const fold: (id: string) => void = useCallback((id: string): void => setChosen((now: ReadonlySet<string>): ReadonlySet<string> => { const next: Set<string> = new Set(now); if (!next.delete(id)) next.add(id); return next; }), []);
  const unfold: (id: string) => void = useCallback((id: string): void => setChosen((now: ReadonlySet<string>): ReadonlySet<string> => (now.has(id) ? now : new Set([...now, id]))), []);
  return useMemo((): OrgPlaces => ({ tree, layout, open, fold, unfold, matches }), [tree, layout, open, fold, unfold, matches]);
}

/** The place a key goes to from `at`; null for a key that goes nowhere. */
export function placeByKey(key: string, at: OrgPlace, { tree, layout }: OrgPlaces): string | null {
  const { order } = layout;
  const i: number = order.indexOf(at.id);
  if (key === 'ArrowDown') return order[i + 1] ?? null;
  if (key === 'ArrowUp') return order[i - 1] ?? null;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const tops: readonly string[] = [...tree.values()][0]?.children ?? [];
  const own: number = tops.findIndex((id: string): boolean => id === at.id || ancestorsIn(tree, at.id).includes(id));
  return tops[own < 0 ? 0 : own + (key === 'ArrowLeft' ? -1 : 1)] ?? null;
}

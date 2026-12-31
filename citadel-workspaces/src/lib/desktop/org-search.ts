/** What a search in the organisation finds: places by name, among those a filter leaves. Pure. */
import type { OrgPlace, OrgTree } from './org-layout';

export function foldForSearch(tree: OrgTree, query: string, among: ReadonlySet<string> | null): ReadonlySet<string> | null {
  const wanted: string = query.trim().toLocaleLowerCase();
  if (wanted === '' && among === null) return null;
  return new Set([...tree.values()].filter((p: OrgPlace): boolean => (among === null || among.has(p.id)) && p.name.toLocaleLowerCase().includes(wanted)).map((p: OrgPlace): string => p.id));
}

/**
 * The spaces a person was added to by name, for the People table in Members and roles.
 *
 * A workspace member reaches every space through the workspace (lib/member-access.ts), so this is
 * not "what they can open": it is where an administrator placed them, which is what the column is
 * for. Pure: the tree is the caller's (the workspace state's nodes, each carrying its member ids).
 */
export interface SpaceListing {
  readonly id: string;
  readonly parent_id: string | null;
  readonly name: string;
  readonly members: readonly string[];
}

/**
 * Names of the spaces that list `memberId`, parents before the spaces inside them, siblings by name.
 * The top spaces are the ones whose parent is not itself a space here: the workspace's record goes by
 * its own id on some servers and by `rootId` on others, and neither is a space.
 */
export function listedSpaces(memberId: string, nodes: Readonly<Record<string, SpaceListing>>, rootId: string): string[] {
  const spaces: SpaceListing[] = Object.values(nodes).filter((node: SpaceListing): boolean => node.id !== rootId && node.parent_id !== null && node.parent_id !== '');
  const ids: Set<string> = new Set<string>(spaces.map((node: SpaceListing): string => node.id));
  const inside = (parentId: string | null): SpaceListing[] => spaces
    .filter((node: SpaceListing): boolean => (parentId === null ? !ids.has(node.parent_id ?? '') : node.parent_id === parentId))
    .sort((a: SpaceListing, b: SpaceListing): number => a.name.localeCompare(b.name));
  const names: string[] = [];
  const walk = (level: SpaceListing[]): void => {
    for (const space of level) {
      if (space.members.includes(memberId)) names.push(space.name);
      walk(inside(space.id));
    }
  };
  walk(inside(null));
  return names;
}

/** What the Spaces column says: the names, or "All" for someone only the workspace lists. */
export function spacesSummary(names: readonly string[]): string {
  return names.length === 0 ? 'All' : names.join(', ');
}

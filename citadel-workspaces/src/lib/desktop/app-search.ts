/** The desktop's search: which of the things that can be opened here a person means by what they typed. Pure. */
export const MAX_FOUND: number = 6;

/** Names that start with the words typed first, then names that hold them; nothing for nothing typed. */
export function foundByName<T extends { readonly name: string }>(all: readonly T[], typed: string): T[] {
  const wanted: string = typed.trim().toLocaleLowerCase();
  if (wanted === '') return [];
  const named = (item: T): string => item.name.toLocaleLowerCase();
  const starts: T[] = all.filter((item: T): boolean => named(item).startsWith(wanted));
  const holds: T[] = all.filter((item: T): boolean => !named(item).startsWith(wanted) && named(item).includes(wanted));
  return [...starts, ...holds].slice(0, MAX_FOUND);
}

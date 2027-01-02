/**
 * Which of a folder's children a typed name means: the one spelled exactly as typed if there is
 * one, otherwise the one that matches ignoring case. Two names differing only in case are both
 * reachable that way, and nobody has to remember whether it was "Received files" or "Received Files".
 */
export function namedIn<T extends { readonly name: string }>(children: readonly T[], typed: string): T | null {
  const exact: T | undefined = children.find((c: T): boolean => c.name === typed);
  if (exact !== undefined) return exact;
  const folded: string = typed.toLowerCase();
  return children.find((c: T): boolean => c.name.toLowerCase() === folded) ?? null;
}

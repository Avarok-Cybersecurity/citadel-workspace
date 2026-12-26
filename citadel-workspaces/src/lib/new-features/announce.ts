/**
 * What the new-features modal shows: once every unshown feature in the registry has said whether
 * it is due for this account, the due ones, in registry order. Pure; the host gathers the facts.
 */

/** `checking` until the feature has what it needs to say (an agent's answer, say). */
export type FeatureDue = 'checking' | 'due' | 'not-due';

export type AnnounceStep =
  | { readonly show: 'wait' }
  | { readonly show: 'nothing' }
  | { readonly show: 'slides'; readonly ids: readonly string[] };

export function announceStep(order: readonly string[], due: ReadonlyMap<string, FeatureDue>): AnnounceStep {
  if (order.some((id: string): boolean => (due.get(id) ?? 'checking') === 'checking')) return { show: 'wait' };
  const ids: string[] = order.filter((id: string): boolean => due.get(id) === 'due');
  return ids.length === 0 ? { show: 'nothing' } : { show: 'slides', ids };
}

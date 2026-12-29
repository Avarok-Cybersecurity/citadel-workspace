/**
 * Whom a note goes to: everyone who can be written to, or the ones chosen. A choice that can no
 * longer be written to (a machine signed out) falls out of it by itself.
 */
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import { visibleLine } from '@/lib/citadel-apps/conversation/visible-text';

export type Chosen = 'everyone' | ReadonlySet<string>;

const writable = (parties: readonly ConversationParty[]): readonly ConversationParty[] => parties.filter((p) => p.writable);

export function recipientsOf(chosen: Chosen, parties: readonly ConversationParty[]): readonly ConversationParty[] {
  return chosen === 'everyone' ? writable(parties) : writable(parties).filter((p) => chosen.has(p.id));
}

/** The choice after `id` is ticked or unticked; choosing every one of them is choosing everyone. */
export function toggled(chosen: Chosen, id: string, parties: readonly ConversationParty[]): Chosen {
  const all: readonly ConversationParty[] = writable(parties);
  const next: Set<string> = new Set(chosen === 'everyone' ? [] : recipientsOf(chosen, parties).map((p) => p.id));
  if (!next.delete(id)) next.add(id);
  return next.size === all.length && all.length > 1 ? 'everyone' : next;
}

export function recipientsLabel(chosen: Chosen, parties: readonly ConversationParty[], everyone: string): string {
  if (chosen === 'everyone') return visibleLine(everyone);
  const names: string[] = recipientsOf(chosen, parties).map((p) => visibleLine(p.name));
  if (names.length === 0) return 'Nobody yet';
  return names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`;
}

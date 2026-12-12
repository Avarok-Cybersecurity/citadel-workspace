/**
 * Where the person's answer to each invitation stands, for every place that shows one (the card,
 * the sidebar, the bell). An invitation with no entry has not been answered.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export type InviteChoice = 'join' | 'decline';

export type InviteAnswer =
  /** Sent; the server has not said yet. */
  | { readonly state: 'answering'; readonly answer: InviteChoice }
  | { readonly state: 'failed'; readonly answer: InviteChoice; readonly message: string };

export const inviteAnswers: ValueStore<ReadonlyMap<string, InviteAnswer>> =
  createValueStore<ReadonlyMap<string, InviteAnswer>>('group-invite-answers', new Map<string, InviteAnswer>());

export function setInviteAnswer(groupId: string, answer: InviteAnswer | null): void {
  const next: Map<string, InviteAnswer> = new Map<string, InviteAnswer>(inviteAnswers.get());
  if (answer === null) next.delete(groupId);
  else next.set(groupId, answer);
  inviteAnswers.set(next);
}

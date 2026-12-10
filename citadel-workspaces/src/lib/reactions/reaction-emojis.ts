/**
 * The reactions this client offers and draws: the picker's list, and the chips built from it.
 *
 * Kept apart from reaction-state.ts, whose fold is on the landing page's path: the list is only
 * read where a chat is open, and 32 emojis there were the landing budget's last 0.1 KB.
 */
import type { Reaction } from 'citadel-workspace-client-ts';

/**
 * The fixed set offered by the picker and drawn as chips. The workspace server refuses
 * anything else for a node channel, so this is the server's list (citadel-workspace-types
 * group_chat.rs), checked equal by reaction-emojis-match-the-server.test.ts. Only ever appended to.
 */
export const REACTION_EMOJIS: readonly string[] = [
  '👍', '❤️', '😂', '😮', '😢', '🎉', '🙏', '🔥', '👏', '😍', '🤔', '😅', '👀', '💯', '✅', '🚀', '😊', '😎', '🙌', '💪', '🤝', '😡', '🥳', '👎', '💡', '⭐', '🤯', '😴', '👋', '🎯', '☕', '❌',
];

export interface ReactionChip {
  emoji: string;
  count: number;
  /** Whether the viewing user is among the reactors. */
  mine: boolean;
  reactorCids: bigint[];
}

/** One chip per emoji with at least one live reaction, in picker order. */
export function reactionChips(current: readonly Reaction[] | undefined, self: bigint | null): ReactionChip[] {
  const live: Reaction[] = (current ?? []).filter((e) => e.active);
  return REACTION_EMOJIS.flatMap((emoji: string): ReactionChip[] => {
    const reactorCids: bigint[] = live.filter((e) => e.emoji === emoji).map((e) => e.reactorCid);
    if (reactorCids.length === 0) return [];
    return [{ emoji, count: reactorCids.length, mine: self !== null && reactorCids.includes(self), reactorCids }];
  });
}

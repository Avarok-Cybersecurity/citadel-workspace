/**
 * Message reactions: what a message holds, and how one change folds into it.
 *
 * Shared by P2P chat and peer groups, which carry the change on different wires
 * (a MessagingLayer variant, a group-body envelope) but must agree on what it
 * means. Pure, so every rule below is tested without a socket or a store.
 *
 * One entry per (reactor, emoji). A change carries the reactor's own clock
 * (`at`) and the entry keeps the latest one, so:
 *   - a redelivery (same `at`) is a no-op: applied once, however often it lands;
 *   - an add that arrives after its own removal (ILM reorders) cannot bring the
 *     reaction back, because the removal is KEPT as `active: false` rather than
 *     deleted. Tombstones are never rendered.
 *
 * Who reacted is never read from a body. Every caller passes the CID the
 * TRANSPORT says spoke, so a peer can only ever touch its own entries -- which
 * is the whole of "only the reactor can remove their own".
 */

import type { GroupReaction, Reaction } from 'citadel-workspace-client-ts';

export type { GroupReaction, Reaction };


/**
 * One reaction entry is the agent's `Reaction`: `at` is the reactor's clock, in milliseconds, when
 * they last changed it (orders and dedupes); `active: false` is a retraction, kept so a late copy
 * of the add cannot resurrect it. A change is the entry it produces.
 */
export type ReactionChange = Reaction;

/**
 * A node channel's entry, from the workspace protocol, whose clock is a u64 (a bigint on the
 * page). A stored transcript written before that may hold it as a number: either is read.
 */
export function fromServerReaction(entry: GroupReaction): Reaction {
  return { emoji: entry.emoji, reactorCid: entry.reactorCid, at: Number(entry.at), active: entry.active };
}

export function toServerReaction(entry: Reaction): GroupReaction {
  return { emoji: entry.emoji, reactorCid: entry.reactorCid, at: BigInt(entry.at), active: entry.active };
}


/**
 * Whether `value` is shaped like one emoji: pictographs and the joiners, selectors, skin tones
 * and flag letters that build them, at most REACTION_MAX_LENGTH code units. Not markup, not text.
 *
 * The fold runs on the landing page's path (group events arrive there) and checks shape only:
 * which emojis exist is the picker's list (reaction-emojis.ts), kept off that path, and decides
 * what is offered and drawn. One a newer peer sends is held, not drawn, until this client knows
 * it. The workspace server and the agent still refuse anything outside their lists.
 */
const REACTION_MAX_LENGTH: number = 16;
const EMOJI_SHAPE: RegExp = /^(?:\p{Extended_Pictographic}|\u200D|\uFE0F|\p{Regional_Indicator}|\p{Emoji_Modifier})+$/u;

export function isReactionShape(value: unknown): value is string {
  return typeof value === 'string' && value.length <= REACTION_MAX_LENGTH && EMOJI_SHAPE.test(value);
}

function sameSlot(entry: Reaction, change: ReactionChange): boolean {
  return entry.reactorCid === change.reactorCid && entry.emoji === change.emoji;
}

/**
 * The reactions after `change`, or null when it changes nothing -- a
 * redelivery, a copy older than what is held, or a value that is not an emoji.
 * Null rather than the same array so a caller can skip the write and the event.
 */
export function foldReaction(
  current: readonly Reaction[] | undefined,
  change: ReactionChange,
): Reaction[] | null {
  if (!isReactionShape(change.emoji) || !Number.isFinite(change.at)) return null;
  const list: readonly Reaction[] = current ?? [];
  const held: Reaction | undefined = list.find((entry) => sameSlot(entry, change));
  if (held && held.at >= change.at) return null;
  const entry: Reaction = { emoji: change.emoji, reactorCid: change.reactorCid, at: change.at, active: change.active };
  return held ? list.map((e) => (sameSlot(e, change) ? entry : e)) : [...list, entry];
}

/**
 * What pressing `emoji` means for `self`: remove it when they already have it,
 * add it otherwise. `at` always moves past the held entry, so two presses in the
 * same millisecond are still two changes rather than a dropped second one.
 */
export function toggleReaction(
  current: readonly Reaction[] | undefined,
  emoji: string,
  self: bigint,
  now: number,
): ReactionChange {
  const held: Reaction | undefined = (current ?? []).find((e) => e.reactorCid === self && e.emoji === emoji);
  return {
    emoji,
    reactorCid: self,
    at: held ? Math.max(now, held.at + 1) : now,
    active: !(held?.active ?? false),
  };
}

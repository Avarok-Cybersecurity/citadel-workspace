/**
 * How often a client says which windows its person is in, and how long what it said holds.
 *
 * Every change is said at once, and leaving too, so these only cover a client that went without a
 * word: its people are gone after `HOLDS_FOR` of its own beats. The beat slows as more people are
 * there, so a crowded place costs the server no more than twice what ten people do.
 */
/** Kept at least this far apart; what changes in between is said together. */
export const MIN_GAP_MS: number = 1_000;
/** One person more is this much more between two beats. */
const MS_PER_PERSON: number = 800;
export const BEAT_MIN_MS: number = 8_000;
export const BEAT_MAX_MS: number = 20_000;
/** With nobody else there: somebody who comes asks, and is answered. */
export const BEAT_ALONE_MS: number = 60_000;
export const HOLDS_FOR: number = 2.5;
/** An answer waits a random part of this, so that a full place does not answer in one breath. */
export const ANSWER_WITHIN_MS: number = 1_500;
/** However many ask, one answer in this long. */
export const ANSWER_GAP_MS: number = 5_000;
/** A page out of sight this long is a person who is not there. */
export const HIDDEN_AFTER_MS: number = 30_000;

/** `others`: the people known to be there besides this one. */
export const beatFor = (others: number): number => (others === 0 ? BEAT_ALONE_MS : Math.min(BEAT_MAX_MS, Math.max(BEAT_MIN_MS, (others + 1) * MS_PER_PERSON)));

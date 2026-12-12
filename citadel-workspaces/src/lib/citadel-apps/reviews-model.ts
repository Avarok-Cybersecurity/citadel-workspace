/**
 * Ratings and reviews as people read them, and what this person may do with one. Pure.
 *
 * `REVIEW_CHARS` is the kernel's `MAX_REVIEW_CHARS` (citadel-workspace-types apps_social.rs);
 * a test reads it there, so the two cannot drift. Characters are counted as the kernel counts
 * them: Unicode scalar values, after surrounding whitespace is trimmed.
 */
import type { AppRating } from 'citadel-workspace-client-ts';

export const REVIEW_CHARS: number = 1000;

/** The kernel's count of a review's characters. */
export const reviewLength = (text: string): number => [...text.trim()].length;

/** The average to one decimal place; null when nobody has rated it. */
export function averageOf(rating: AppRating): number | null {
  return rating.count === 0 ? null : Math.round((rating.total_stars / rating.count) * 10) / 10;
}

const ratings = (n: number): string => (n === 1 ? '1 rating' : `${n} ratings`);

/** "4.3 out of 5 · 12 ratings", or that nobody here has rated it. */
export function ratingLine(rating: AppRating): string {
  const average: number | null = averageOf(rating);
  return average === null ? 'No ratings in this workspace yet' : `${average.toFixed(1)} out of 5 · ${ratings(rating.count)}`;
}

/** The short form on a card: "★ 4.3 (12)". */
export function ratingBadge(rating: AppRating): string | null {
  const average: number | null = averageOf(rating);
  return average === null ? null : `★ ${average.toFixed(1)} (${rating.count})`;
}

export const starsLabel = (stars: number): string => (stars === 1 ? '1 star out of 5' : `${stars} stars out of 5`);

/** The kernel's rule (reviews.rs `may_remove`): the author, or whoever manages the workspace's apps. */
export const mayRemoveReview = (author: string, me: string, managesApps: boolean): boolean => author === me || managesApps;

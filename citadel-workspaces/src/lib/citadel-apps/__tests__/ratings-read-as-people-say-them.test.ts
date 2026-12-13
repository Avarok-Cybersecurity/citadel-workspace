/**
 * Ratings as people read them, and the review limit the form counts against, which is the
 * kernel's own constant read from its source so the two cannot drift.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppRating } from 'citadel-workspace-client-ts';
import { averageOf, mayRemoveReview, ratingBadge, ratingLine, REVIEW_CHARS, reviewLength, starsLabel } from '../reviews-model';

const rating = (count: number, total_stars: number): AppRating => ({ app_id: 'a', count, total_stars });

describe('ratings and reviews', () => {
  it('reads the average to one place, and says when nobody has rated it', () => {
    expect(averageOf(rating(0, 0))).toBeNull();
    expect(ratingLine(rating(3, 13))).toBe('4.3 out of 5 · 3 ratings');
    expect(ratingLine(rating(1, 5))).toBe('5.0 out of 5 · 1 rating');
    expect(ratingLine(rating(0, 0))).toBe('No ratings in this workspace yet');
    expect(ratingBadge(rating(0, 0))).toBeNull();
    expect(ratingBadge(rating(2, 7))).toBe('★ 3.5 (2)');
    expect(starsLabel(1)).toBe('1 star out of 5');
  });

  it('counts characters as the kernel does: scalar values, trimmed', () => {
    expect(reviewLength('  😀é  ')).toBe(2);
  });

  it('lets the author or an apps manager remove a review, and nobody else', () => {
    expect(mayRemoveReview('bob', 'bob', false)).toBe(true);
    expect(mayRemoveReview('bob', 'alice', true)).toBe(true);
    expect(mayRemoveReview('bob', 'alice', false)).toBe(false);
  });

  it('limits a review to the kernel’s MAX_REVIEW_CHARS', () => {
    const rust: string = readFileSync(resolve(__dirname, '../../../../../citadel-workspace-types/src/apps_social.rs'), 'utf8');
    const found: RegExpMatchArray | null = rust.match(/pub const MAX_REVIEW_CHARS: usize = ([\d_]+);/);
    expect(found).not.toBeNull();
    expect(REVIEW_CHARS).toBe(Number((found as RegExpMatchArray)[1].replace(/_/g, '')));
  });
});

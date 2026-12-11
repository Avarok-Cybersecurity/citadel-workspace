/**
 * What members say about apps is read exactly: asks, their answers, reviews and ratings as the
 * kernel sends them, the two new refusals, and any near miss as not an answer at all.
 */
import { describe, expect, it } from 'vitest';
import type { AppRating, AppReview, InstallAsk } from 'citadel-workspace-client-ts';
import { readSocialAnswer } from '../apps-social-answer';
import { readAppsAnswer } from '../apps-answer';

const ASK: InstallAsk = {
  id: 'k1', app_id: 'dev.shrink', app_name: 'Shrink', version: '1.0.0', scope: { NodeTree: 'eng' },
  capabilities: ['files.write'], note: 'For the screenshots', asked_by: 'teo', asked_at_ms: 5n, state: 'Open',
};
const REVIEW: AppReview = { app_id: 'dev.poll', author: 'noor', stars: 5, text: 'Good', at_ms: 9n };
const RATING: AppRating = { app_id: 'dev.poll', count: 2, total_stars: 9 };

describe('social answers are read exactly', () => {
  it('reads each answer', () => {
    expect(readSocialAnswer({ AskSent: { ask: ASK, approvers: 2 } })).toEqual({ kind: 'ask-sent', ask: ASK, approvers: 2 });
    expect(readSocialAnswer({ InstallAsks: { mine: [ASK], to_answer: [] } })).toEqual({ kind: 'install-asks', mine: [ASK], toAnswer: [] });
    const approved: InstallAsk = { ...ASK, state: { Approved: { by: 'mara', at_ms: 6n, install_id: 'i1' } } };
    expect(readSocialAnswer({ AskAnswered: { ask: approved } })).toEqual({ kind: 'ask-answered', ask: approved });
    expect(readSocialAnswer({ Reviewed: { review: REVIEW } })).toEqual({ kind: 'reviewed', review: REVIEW });
    expect(readSocialAnswer({ Reviews: { app_id: 'dev.poll', rating: RATING, reviews: [REVIEW], may_review: false } }))
      .toEqual({ kind: 'reviews', appId: 'dev.poll', rating: RATING, reviews: [REVIEW], mayReview: false });
    expect(readSocialAnswer({ ReviewRemoved: { app_id: 'dev.poll', author: 'noor' } })).toEqual({ kind: 'review-removed', appId: 'dev.poll', author: 'noor' });
    expect(readSocialAnswer({ Ratings: { ratings: [RATING] } })).toEqual({ kind: 'ratings', ratings: [RATING] });
  });

  it('refuses a near miss', () => {
    expect(readSocialAnswer({ Reviewed: { review: { ...REVIEW, stars: 6 } } })).toBeNull();
    expect(readSocialAnswer({ Reviewed: { review: { ...REVIEW, at_ms: 9 } } })).toBeNull();
    expect(readSocialAnswer({ AskSent: { ask: { ...ASK, state: 'Pending' }, approvers: 1 } })).toBeNull();
    expect(readSocialAnswer({ AskSent: { ask: { ...ASK, extra: 1 }, approvers: 1 } })).toBeNull();
    expect(readSocialAnswer({ Ratings: { ratings: [{ ...RATING, count: -1 }] } })).toBeNull();
  });

  it('knows the refusals an ask can meet', () => {
    expect(readAppsAnswer({ Refused: 'NobodyCanApprove' })).toEqual({ kind: 'refused', refusal: 'NobodyCanApprove' });
    const answered = { Declined: { by: 'mara', at_ms: 1n } };
    expect(readAppsAnswer({ Refused: { AlreadyAnswered: answered } })).toEqual({ kind: 'refused', refusal: { AlreadyAnswered: answered } });
    expect(readAppsAnswer({ Refused: { AlreadyAnswered: 'Maybe' } })).toEqual({ kind: 'malformed' });
  });
});

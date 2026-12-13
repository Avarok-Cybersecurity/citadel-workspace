/**
 * What members say about apps, over the apps transport: rating and reviewing an app, the reviews
 * of one app, removing a review, and every app's rating. Each answer is matched to its request
 * by the app (and author) it names, so a stray answer about another app is never taken as ours.
 */
import type { AppRating, AppReview } from 'citadel-workspace-client-ts';
import { ask, type AppsResult, type AppsTransport, type Of } from './apps-operations';

export interface ReviewsView {
  rating: AppRating;
  /** Newest first. */
  reviews: AppReview[];
  /** Whether an install of the app concerns this person, so they may rate it. */
  mayReview: boolean;
}

export const rateApp = (t: AppsTransport, appId: string, stars: number, text: string): Promise<AppsResult<AppReview>> =>
  ask(t, { RateApp: { app_id: appId, stars, text } }, 'reviewed', (a: Of<'reviewed'>): boolean => a.review.app_id === appId, (a: Of<'reviewed'>): AppReview => a.review);

export const listReviews = (t: AppsTransport, appId: string): Promise<AppsResult<ReviewsView>> =>
  ask(t, { ListReviews: { app_id: appId } }, 'reviews', (a: Of<'reviews'>): boolean => a.appId === appId,
    (a: Of<'reviews'>): ReviewsView => ({ rating: a.rating, reviews: a.reviews, mayReview: a.mayReview }));

export const removeReview = (t: AppsTransport, appId: string, author: string): Promise<AppsResult<string>> =>
  ask(t, { RemoveReview: { app_id: appId, author } }, 'review-removed', (a: Of<'review-removed'>): boolean => a.appId === appId && a.author === author,
    (a: Of<'review-removed'>): string => a.author);

/** Every app's rating this person may see, by app id. */
export const listRatings = (t: AppsTransport): Promise<AppsResult<ReadonlyMap<string, AppRating>>> =>
  ask(t, 'ListRatings', 'ratings', (): boolean => true,
    (a: Of<'ratings'>): ReadonlyMap<string, AppRating> => new Map(a.ratings.map((r: AppRating): [string, AppRating] => [r.app_id, r])));

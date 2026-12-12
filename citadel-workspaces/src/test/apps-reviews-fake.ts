/**
 * The reviews part of the kernel's apps handler (apps_reviews.rs, apps/reviews.rs), for the
 * contract fake (apps-kernel-fake.ts): its rules written out again here, not imported from the
 * UI. A member may rate an app an install of which they can see; the author or a manager may
 * remove a review; a member may change their review at most every 30 seconds of `now`.
 */
import type { AppInstall, AppReview, AppsRequest } from 'citadel-workspace-client-ts';

export interface ReviewsWorld {
  me: string;
  installs: AppInstall[];
  permissions: Set<string>;
}

const EDIT_INTERVAL_MS: bigint = 30_000n;

export class FakeReviews {
  /** Every app's reviews, in the order they were written (oldest first). */
  readonly byApp: Map<string, AppReview[]> = new Map<string, AppReview[]>();
  /** The kernel's clock, in milliseconds. */
  now: bigint = 1_000_000n;

  private rating(appId: string): { app_id: string; count: number; total_stars: number } {
    const all: AppReview[] = this.byApp.get(appId) ?? [];
    return { app_id: appId, count: all.length, total_stars: all.reduce((n: number, r: AppReview) => n + r.stars, 0) };
  }

  /** The raw answer to a reviews request; undefined for any other request. */
  answer(request: AppsRequest, w: ReviewsWorld): unknown {
    if (request === 'ListRatings') return { Ratings: { ratings: [...this.byApp.keys()].filter((id: string) => (this.byApp.get(id) ?? []).length > 0).map((id: string) => this.rating(id)) } };
    if (typeof request !== 'object') return undefined;
    if ('ListReviews' in request) {
      const id: string = request.ListReviews.app_id;
      const mayReview: boolean = w.installs.some((i: AppInstall) => i.app_id === id);
      return { Reviews: { app_id: id, rating: this.rating(id), reviews: [...(this.byApp.get(id) ?? [])].reverse(), may_review: mayReview } };
    }
    if ('RateApp' in request) {
      const { app_id, stars, text } = request.RateApp;
      if (!w.installs.some((i: AppInstall) => i.app_id === app_id)) return { Refused: 'Unavailable' };
      if (stars < 1 || stars > 5) return { Refused: { Limit: 'stars are 1 to 5' } };
      if ([...text.trim()].length > 1000) return { Refused: { Limit: 'a review is at most 1000 characters' } };
      const all: AppReview[] = this.byApp.get(app_id) ?? [];
      const previous: AppReview | undefined = all.find((r: AppReview) => r.author === w.me);
      if (previous !== undefined && this.now - previous.at_ms < EDIT_INTERVAL_MS) return { Refused: { Limit: 'changed a moment ago' } };
      const review: AppReview = { app_id, author: w.me, stars, text: text.trim(), at_ms: this.now };
      this.byApp.set(app_id, [...all.filter((r: AppReview) => r.author !== w.me), review]);
      return { Reviewed: { review } };
    }
    if ('RemoveReview' in request) {
      const { app_id, author } = request.RemoveReview;
      if (author !== w.me && !w.permissions.has('AppManage')) return { Refused: 'Unavailable' };
      const all: AppReview[] = this.byApp.get(app_id) ?? [];
      if (!all.some((r: AppReview) => r.author === author)) return { Refused: 'Unavailable' };
      this.byApp.set(app_id, all.filter((r: AppReview) => r.author !== author));
      return { ReviewRemoved: { app_id, author } };
    }
    return undefined;
  }
}

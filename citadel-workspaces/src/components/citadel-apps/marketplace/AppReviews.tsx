/**
 * "Reviews from this workspace" on an app's page: the rating, the reviews newest first, and, for
 * a member an install of the app reaches, their own rating to give or change. Reviews never
 * leave the workspace; the server decides who may write and remove them, and this follows it.
 */
import type { AppReview } from 'citadel-workspace-client-ts';
import type { AppsFailure, AppsTransport } from '@/lib/workspace-service/apps-operations';
import { mayRemoveReview, ratingLine } from '@/lib/citadel-apps/reviews-model';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { useAppReviews, type AppReviews as Reviews, type ReviewsState } from './use-app-reviews';
import { ReviewForm } from './ReviewForm';
import { ReviewItem } from './ReviewItem';

interface AppReviewsProps {
  transport: AppsTransport;
  appId: string;
  me: string;
  managesApps: boolean;
}

/**
 * The form already keeps the stars and the length within the server's limits, so the one limit
 * left for a post to meet is how soon a review may change again.
 */
const tooSoon = (refusal: AppsFailure): boolean => typeof refusal === 'object' && 'Limit' in refusal;

export function reviewRefusalCopy(refusal: AppsFailure): string {
  return tooSoon(refusal) ? 'You changed your review a moment ago. Wait half a minute and try again.' : `It was not saved. ${refusalCopy(refusal)}`;
}

function ReviewRefused({ refusal, reviews }: { refusal: AppsFailure; reviews: Reviews }): JSX.Element {
  return (
    <div data-testid="apps-reviews-refused">
      <RecoveryNotice
        recovery={tooSoon(refusal) ? recovery('apps.review-too-soon', { dismiss: reviews.dismiss }) : recovery('apps.review-not-saved', { retry: reviews.retry })}
        message={<p className="break-words">{reviewRefusalCopy(refusal)}</p>}
      />
    </div>
  );
}

export function AppReviews({ transport, appId, me, managesApps }: AppReviewsProps): JSX.Element {
  const r: Reviews = useAppReviews(transport, appId);
  const s: ReviewsState = r.state;
  return (
    <section className="flex flex-col gap-[8px]" aria-labelledby="apps-reviews-heading" data-testid="apps-reviews">
      <h4 id="apps-reviews-heading" className="text-sm font-medium text-foreground">Reviews from this workspace</h4>
      {s.kind === 'loading' && <p role="status" className="text-sm text-muted-foreground">Loading reviews…</p>}
      {s.kind === 'failed' && <p className="text-sm text-muted-foreground" data-testid="apps-reviews-failed">Reviews could not be loaded. {refusalCopy(s.refusal)}</p>}
      {s.kind === 'ready' && (
        <>
          <p className="text-sm text-foreground" data-testid="apps-reviews-rating">{ratingLine(s.view.rating)}</p>
          {s.view.mayReview
            ? <ReviewForm key={mineOf(s.view.reviews, me)?.at_ms.toString() ?? 'none'} mine={mineOf(s.view.reviews, me)} busy={r.busy} onPost={r.post} />
            : <p className="text-xs text-muted-foreground" data-testid="apps-reviews-why-not">Only members who have it installed can rate it.</p>}
          {r.refused !== null && <ReviewRefused refusal={r.refused} reviews={r} />}
          {s.view.reviews.length > 0 && (
            <ul className="flex flex-col" data-testid="apps-review-list">
              {s.view.reviews.map((review: AppReview) => (
                <ReviewItem key={review.author} review={review} me={me} mayRemove={mayRemoveReview(review.author, me, managesApps)} busy={r.busy} onRemove={r.remove} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

const mineOf = (reviews: readonly AppReview[], me: string): AppReview | null => reviews.find((x: AppReview) => x.author === me) ?? null;

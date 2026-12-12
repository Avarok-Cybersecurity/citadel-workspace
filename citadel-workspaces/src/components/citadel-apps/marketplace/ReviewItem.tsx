/**
 * One review: who wrote it, their stars and their words (a text node, never markup). Its author,
 * or whoever manages the workspace's apps, may remove it; removing someone else's asks first.
 */
import { useState } from 'react';
import type { AppReview } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import { starsLabel } from '@/lib/citadel-apps/reviews-model';

interface ReviewItemProps {
  review: AppReview;
  me: string;
  mayRemove: boolean;
  busy: boolean;
  onRemove: (author: string) => Promise<void>;
}

export function ReviewItem({ review, me, mayRemove, busy, onRemove }: ReviewItemProps): JSX.Element {
  const [confirming, setConfirming] = useState<boolean>(false);
  const own: boolean = review.author === me;
  return (
    <li className="flex flex-col gap-[4px] border-b border-border py-[8px] last:border-b-0" data-testid="apps-review" data-author={review.author}>
      <div className="flex flex-wrap items-baseline gap-x-[8px]">
        <span className="break-words text-sm font-medium text-foreground">{own ? 'You' : review.author}</span>
        <span role="img" aria-label={starsLabel(review.stars)} className="text-sm text-warning-emphasis">{'★'.repeat(review.stars)}</span>
      </div>
      {review.text !== '' && <p className="whitespace-pre-wrap break-words text-sm text-foreground/80">{review.text}</p>}
      {mayRemove && !confirming && (
        <Button variant="ghost" className="min-h-[44px] self-start px-[8px]" disabled={busy} onClick={(): void => { if (own) void onRemove(review.author); else setConfirming(true); }} data-testid="apps-review-remove">
          {own ? 'Remove my review' : 'Remove'}
        </Button>
      )}
      {confirming && (
        <div className="flex flex-wrap items-center gap-[8px]" data-testid="apps-review-remove-confirm">
          <span className="break-words text-sm text-foreground">Remove {review.author}’s review for everyone?</span>
          <Button variant="destructive" className="min-h-[44px]" disabled={busy} onClick={(): void => { void onRemove(review.author).then((): void => setConfirming(false)); }} data-testid="apps-review-remove-yes">Remove</Button>
          <Button variant="outline" className="min-h-[44px]" onClick={(): void => setConfirming(false)}>Keep</Button>
        </div>
      )}
    </li>
  );
}

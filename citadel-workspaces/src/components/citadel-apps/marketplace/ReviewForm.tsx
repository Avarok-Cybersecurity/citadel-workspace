/**
 * This person's rating and review of an app they installed: five stars to pick from and an
 * optional short text, counted as the server counts it. Their earlier review, if any, is where
 * it starts; posting replaces it.
 */
import { useState } from 'react';
import type { AppReview } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { REVIEW_CHARS, reviewLength, starsLabel } from '@/lib/citadel-apps/reviews-model';

interface ReviewFormProps {
  mine: AppReview | null;
  busy: boolean;
  onPost: (stars: number, text: string) => Promise<void>;
}

const STARS: readonly number[] = [1, 2, 3, 4, 5];

export function ReviewForm({ mine, busy, onPost }: ReviewFormProps): JSX.Element {
  const [stars, setStars] = useState<number | null>(mine?.stars ?? null);
  const [text, setText] = useState<string>(mine?.text ?? '');
  const length: number = reviewLength(text);
  const tooLong: boolean = length > REVIEW_CHARS;
  return (
    <form
      className="flex flex-col gap-[8px] rounded-lg border border-border p-[12px]"
      data-testid="apps-review-form"
      onSubmit={(e: React.FormEvent<HTMLFormElement>): void => { e.preventDefault(); if (stars !== null && !tooLong) void onPost(stars, text); }}
    >
      <p id="apps-review-stars-label" className="text-sm font-medium text-foreground">{mine === null ? 'Rate this app' : 'Your rating'}</p>
      <div role="radiogroup" aria-labelledby="apps-review-stars-label" className="flex flex-wrap gap-[4px]">
        {STARS.map((n: number) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={starsLabel(n)}
            onClick={(): void => setStars(n)}
            data-testid={`apps-review-star-${n}`}
            className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${stars !== null && n <= stars ? 'text-warning-emphasis' : 'text-muted-foreground'}`}
          >
            <span aria-hidden="true">{stars !== null && n <= stars ? '★' : '☆'}</span>
          </button>
        ))}
      </div>
      <label htmlFor="apps-review-text" className="text-sm text-foreground">Your review (optional)</label>
      <Textarea id="apps-review-text" value={text} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>): void => setText(e.target.value)} aria-describedby="apps-review-count" data-testid="apps-review-text" />
      <p id="apps-review-count" className={`text-xs ${tooLong ? 'text-destructive-emphasis' : 'text-muted-foreground'}`} data-testid="apps-review-count">
        {tooLong ? `${length - REVIEW_CHARS} characters too long` : `${length} of ${REVIEW_CHARS} characters`}
      </p>
      <Button type="submit" className="min-h-[44px] self-start" disabled={busy || stars === null || tooLong} data-testid="apps-review-post">
        {mine === null ? 'Post review' : 'Update review'}
      </Button>
    </form>
  );
}

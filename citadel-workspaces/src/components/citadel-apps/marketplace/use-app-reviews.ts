/**
 * One app's reviews while its page is open: read once, and read again after this person posts or
 * removes one, so what is shown is always the server's list and rating, never a local guess.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AppReview } from 'citadel-workspace-client-ts';
import { listReviews, rateApp, removeReview, type ReviewsView } from '@/lib/workspace-service/apps-social-operations';
import type { AppsFailure, AppsResult, AppsTransport } from '@/lib/workspace-service/apps-operations';

export type ReviewsState =
  | { kind: 'loading' }
  | { kind: 'failed'; refusal: AppsFailure }
  | { kind: 'ready'; view: ReviewsView };

export interface AppReviews {
  state: ReviewsState;
  /** A post or removal is on its way. */
  busy: boolean;
  /** Why the last post or removal was refused; null when it was not. */
  refused: AppsFailure | null;
  /** Failure shows as `refused`, never as a value to check. */
  post: (stars: number, text: string) => Promise<void>;
  remove: (author: string) => Promise<void>;
  /** Sends the refused post or removal again; rejects when it is refused again. */
  retry: () => Promise<void>;
  /** Puts the refusal away. */
  dismiss: () => void;
}

export function useAppReviews(transport: AppsTransport, appId: string): AppReviews {
  const [state, setState] = useState<ReviewsState>({ kind: 'loading' });
  const [busy, setBusy] = useState<boolean>(false);
  const [refused, setRefused] = useState<AppsFailure | null>(null);
  const [generation, setGeneration] = useState<number>(0);

  useEffect(() => {
    let live: boolean = true;
    void listReviews(transport, appId).then((r: AppsResult<ReviewsView>): void => {
      if (live) setState(r.ok ? { kind: 'ready', view: r.value } : { kind: 'failed', refusal: r.refusal });
    });
    return (): void => { live = false; };
  }, [transport, appId, generation]);

  const last: MutableRefObject<(() => Promise<AppsResult<unknown>>) | null> = useRef<(() => Promise<AppsResult<unknown>>) | null>(null);

  /** Sends it and keeps any refusal in `refused`, which the section draws; answers that refusal, null when it went through. */
  const write: (send: () => Promise<AppsResult<unknown>>) => Promise<AppsFailure | null> = useCallback(async (send: () => Promise<AppsResult<unknown>>): Promise<AppsFailure | null> => {
    last.current = send;
    setBusy(true);
    setRefused(null);
    const r: AppsResult<unknown> = await send();
    setBusy(false);
    if (!r.ok) {
      setRefused(r.refusal);
      return r.refusal;
    }
    setGeneration((g: number) => g + 1);
    return null;
  }, []);

  const post: (stars: number, text: string) => Promise<void> = useCallback(async (stars: number, text: string): Promise<void> => {
    await write((): Promise<AppsResult<AppReview>> => rateApp(transport, appId, stars, text));
  }, [write, transport, appId]);
  const remove: (author: string) => Promise<void> = useCallback(async (author: string): Promise<void> => {
    await write((): Promise<AppsResult<string>> => removeReview(transport, appId, author));
  }, [write, transport, appId]);
  const retry: () => Promise<void> = useCallback(async (): Promise<void> => {
    const send: (() => Promise<AppsResult<unknown>>) | null = last.current;
    if (send === null || (await write(send)) !== null) throw new Error('It was not saved this time either.');
  }, [write]);
  const dismiss: () => void = useCallback((): void => setRefused(null), []);

  return { state, busy, refused, post, remove, retry, dismiss };
}

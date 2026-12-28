/**
 * The browser's own question before the page is closed or reloaded by hand, while it holds a message
 * no agent has taken for a few seconds and this device could not keep (text-kept.ts). Listened for only then: a page with a `beforeunload` listener is not kept by
 * the browser's back-forward cache. The app's own reload carries the messages, so it asks nothing.
 */
import { leavingWithEverything } from './draft-handoff';
import { allTextKept } from './text-kept';
import { unsentToTell } from './unsent-messages';

export function askBeforeLeavingUnsent(page: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
  const ask = (event: BeforeUnloadEvent): void => {
    if (leavingWithEverything()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  const arm = (): void => {
    page.removeEventListener('beforeunload', ask);
    if (unsentToTell.get().length > 0 && !allTextKept.get()) page.addEventListener('beforeunload', ask);
  };
  arm();
  const stops: ReadonlyArray<() => void> = [unsentToTell.subscribe(arm), allTextKept.subscribe(arm)];
  return (): void => { stops.forEach((stop: () => void): void => stop()); page.removeEventListener('beforeunload', ask); };
}

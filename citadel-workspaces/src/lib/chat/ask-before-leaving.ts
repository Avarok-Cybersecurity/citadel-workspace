/**
 * The browser's own question before the page is closed or reloaded by hand, while it holds a message
 * no agent has taken for a few seconds. Listened for only then: a page with a `beforeunload` listener is not kept by
 * the browser's back-forward cache. The app's own reload carries the messages, so it asks nothing.
 */
import { leavingWithEverything } from './draft-handoff';
import { unsentToTell } from './unsent-messages';

export function askBeforeLeavingUnsent(page: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
  const ask = (event: BeforeUnloadEvent): void => {
    if (leavingWithEverything()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  const arm = (): void => {
    page.removeEventListener('beforeunload', ask);
    if (unsentToTell.get().length > 0) page.addEventListener('beforeunload', ask);
  };
  arm();
  const stop: () => void = unsentToTell.subscribe(arm);
  return (): void => { stop(); page.removeEventListener('beforeunload', ask); };
}

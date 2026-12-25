/**
 * The browser's agent runs the accounts from an old copy, with nobody asked: the installed agent
 * went away, and had not copied to this browser for a while. Said once, as it happens, until it is closed: nobody may be looking. Where the
 * person chose the browser, the dialog had said it before they did (claim-guard-words.ts).
 */
import { toast } from 'sonner';
import { BROWSER_COPY_STALE_AFTER_MS, browserCopy, type BrowserCopy } from './claim-guard';
import { oldCopyRuns } from './claim-guard-words';
import { browserCopyAge, personChoseTheBrowser } from './installed-agent-recovery';

/** The copy the page kept while the installed agent was the writer, good until `currentUntilMs`. */
export function dateTheCopy(currentUntilMs: number, nowMs: number): void {
  browserCopyAge.set(browserCopy({ holder: 'installed-agent', expiresAtMs: currentUntilMs, nowMs, staleAfterMs: BROWSER_COPY_STALE_AFTER_MS }));
}

export function sayAnOldCopyRuns(): void {
  const copy: BrowserCopy = browserCopyAge.get();
  if (copy.kind !== 'stale' || personChoseTheBrowser()) return;
  browserCopyAge.set({ kind: 'unknown' });
  toast.warning(oldCopyRuns(copy.lapsedAgoMs), { duration: Infinity, closeButton: true });
}

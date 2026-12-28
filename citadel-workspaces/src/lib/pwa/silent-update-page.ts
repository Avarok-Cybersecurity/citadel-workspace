/**
 * The browser's side of the silent update (silent-update.ts): who is signed in, read from this
 * tab, the other tabs' registrations and the agent's own session list; whether the page is quiet;
 * and the two outcomes. Loaded on the first deploy notice only (watch-deployed-version.ts), so the
 * session singletons stay off the landing page's critical path.
 */
import { connectionManager } from '@/lib/connection';
import type { ActiveSessionsResult } from '@/lib/connection/queries';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import type { InstanceInfo } from '@/lib/multi-instance/instance-manager-types';
import { agentDownload, agentDownloadText } from '@/lib/mobile-onboarding/agent-download';
import { browserSessionStorage, reloadKeepingDrafts, reloadKeepsText } from '@/lib/chat/draft-handoff';
import { alreadyLeftThisBuild, markLeavingThisBuild } from './left-this-build';
import { installNewWorker } from './apply-waiting-update';
import { onReloadSafe, reloadIsSafe } from './reload-safety';
import { createSilentUpdater, nobodySignedIn, type SilentUpdateIO } from './silent-update';
import type { DeployNotice } from './deploy-notice';
import { tellUpdateProgress, updateProgress } from './update-progress';

/** How long the agent has to say which sessions it holds before this browser's own store decides. */
export const SESSIONS_ANSWER_WAIT_MS: number = 5_000;
/** A keystroke this recent is someone typing, even into a field they have just emptied. */
export const TYPING_QUIET_MS: number = 3_000;
/** How often a busy page is looked at again: a navigation away from a form fires no event of its own. */
export const QUIET_RECHECK_MS: number = 5_000;

const TEXT_TYPES: ReadonlySet<string> = new Set(['', 'text', 'email', 'password', 'search', 'url', 'tel', 'number']);

/** A field holding something the person typed: its value differs from what the page put there. */
export function formHasEdits(doc: Document): boolean {
  for (const el of Array.from(doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'))) {
    if (el instanceof HTMLInputElement && !TEXT_TYPES.has(el.type)) continue;
    if (el.value !== el.defaultValue) return true;
  }
  return false;
}

async function agentAnswer(): Promise<ActiveSessionsResult | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late: Promise<null> = new Promise<null>((resolve: (v: null) => void): void => { timer = setTimeout((): void => resolve(null), SESSIONS_ANSWER_WAIT_MS); });
  try {
    return await Promise.race([connectionManager.getActiveSessionsResult(), late]);
  } finally {
    clearTimeout(timer);
  }
}

let lastKeyAt: number = Number.NEGATIVE_INFINITY;
const noteInput = (): void => { lastKeyAt = Date.now(); };

function pageIO(show: (notice: DeployNotice) => void): SilentUpdateIO {
  document.addEventListener('input', noteInput, { capture: true, passive: true });
  return {
    signedOut: async (): Promise<boolean> => nobodySignedIn({
      thisTab: instanceManager.cid,
      otherTabs: instanceManager.getAllInstances().map((i: InstanceInfo): bigint | null => i.cid),
      agent: await agentAnswer(),
      remembered: connectionManager.getStoredSessionsArray().length,
    }),
    alreadyTried: alreadyLeftThisBuild,
    busy: (): boolean => Date.now() - lastKeyAt < TYPING_QUIET_MS
      || formHasEdits(document)
      || agentDownloadText(agentDownload.get()) !== null
      || !reloadIsSafe()
      || !reloadKeepsText(browserSessionStorage()),
    whenMaybeQuiet: (run: () => void): (() => void) => {
      const poll: number = window.setInterval(run, QUIET_RECHECK_MS);
      const stops: Array<() => void> = [onReloadSafe(run), agentDownload.subscribe(run)];
      return (): void => {
        window.clearInterval(poll);
        for (const s of stops) s();
      };
    },
    install: (): Promise<boolean> => installNewWorker(navigator.serviceWorker as ServiceWorkerContainer | undefined),
    show,
    // As the banner's press does (DeployBanner): drafts are carried, though a signed-out page has none.
    apply: (notice: DeployNotice, failed: () => void): void => {
      // The banner's own progress carries the outcome (apply-waiting-update.ts tells it `failed`);
      // nobody sees it here, so it is only listened to, and put away before the banner is raised.
      markLeavingThisBuild();
      tellUpdateProgress({ kind: 'pressed', unseen: true });
      const stop: () => void = updateProgress.subscribe((): void => {
        if (updateProgress.get().kind !== 'failed') return;
        stop();
        tellUpdateProgress({ kind: 'reset' });
        failed();
      });
      reloadKeepingDrafts(browserSessionStorage(), notice.accept);
    },
  };
}

let router: ((notice: DeployNotice) => void) | null = null;

/** Route `notice` silently where nobody is signed in; `show` raises the banner otherwise. */
export function routeSilently(notice: DeployNotice, show: (notice: DeployNotice) => void): void {
  router ??= createSilentUpdater(pageIO(show));
  router(notice);
}

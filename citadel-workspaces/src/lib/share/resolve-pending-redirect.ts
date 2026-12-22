/**
 * After sign-in: open the secure link the visitor arrived with, or go where sign-in goes anyway.
 *
 * Every success path -- the landing page's join and sign-in, the connect page, the switch to an
 * existing session, and the workspace loader once its session is up -- comes through here, so a
 * link survives whichever way the visitor got in. It is resolved through this tab's session, and
 * only when that session is on the server the link names; the target the server answers with is
 * checked again (target-rules.ts) before it is navigated to. Anything else is the one answer,
 * "This link isn't available to you", the same for unknown, expired, used up and not for you.
 */
import { sessionIsOnServer } from '@/lib/sessions/same-server';
import { getWorkspacePath } from '@/lib/workspace-navigation';
import type { PendingRedirect } from './pending-redirect';
import { validateShareTarget } from './target-rules';
import type { ResolveOutcome } from '@/lib/workspace-service/secure-links-operations';

export interface RedirectDeps {
  peek: () => PendingRedirect | null;
  take: () => PendingRedirect | null;
  /** Whether this tab's session can carry a request yet. */
  ready: () => boolean;
  /** The server this tab's session is on, or null when it is not known. */
  sessionServer: () => Promise<string | null>;
  /** The account this tab's session is, or null when it is not known. */
  sessionAccount: () => Promise<string | null>;
  resolve: (token: string) => Promise<ResolveOutcome>;
  navigate: (path: string) => void;
  unavailable: (notice: UnavailableNotice) => void;
}

export interface UnavailableNotice {
  title: string;
  detail: string;
}

const LINK_TITLE: string = "This link isn't available to you";

export const UNAVAILABLE_COPY: { generic: UnavailableNotice; otherServer: (server: string) => UnavailableNotice; wakeExpired: UnavailableNotice } = {
  generic: { title: LINK_TITLE, detail: 'It may have expired or been used, or it was made for someone else.' },
  otherServer: (server: string): UnavailableNotice => ({ title: LINK_TITLE, detail: `It belongs to the workspace at ${server}. Sign in to an account there to open it.` }),
  // A wake link is made for its recipient alone and never used up, so the one refusal its
  // recipient meets is its end (wake-notifications-flow-and-tests.md §1).
  wakeExpired: { title: 'This notification has expired', detail: 'Whatever it was about is in your workspace.' },
};

/**
 * Whether this tab may ask about `pending` now: a shared link, through any session; a wake link,
 * only through its own account's. Another account's leaves it waiting for the switch the notice
 * asks for, and tells the server nothing.
 */
async function isForThisSession(deps: RedirectDeps, pending: PendingRedirect): Promise<boolean> {
  return pending.account === undefined || (await deps.sessionAccount()) === pending.account;
}

/**
 * `fallback` is where to go when there is no link to open, or it cannot be opened: the workspace
 * for a sign-in path, null for the loader, which is already there. A session not yet ready leaves
 * the link waiting for the loader, which calls this again once it is.
 */
export async function resolvePendingRedirectWith(deps: RedirectDeps, fallback: string | null): Promise<void> {
  const go = (path: string | null): void => { if (path !== null) deps.navigate(path); };
  const waiting: PendingRedirect | null = deps.peek();
  if (waiting === null || !deps.ready() || !(await isForThisSession(deps, waiting))) { go(fallback); return; }
  const pending: PendingRedirect | null = deps.take();
  if (pending === null) { go(fallback); return; }

  const server: string | null = await deps.sessionServer();
  if (server === null || !sessionIsOnServer({ server_address: server }, pending.server)) {
    deps.unavailable(UNAVAILABLE_COPY.otherServer(pending.server));
    go(fallback);
    return;
  }

  let outcome: ResolveOutcome;
  try {
    outcome = await deps.resolve(pending.token);
  } catch {
    outcome = { kind: 'unavailable' };
  }
  if (outcome.kind === 'resolved' && validateShareTarget(outcome.target)) {
    deps.navigate(outcome.target);
    return;
  }
  deps.unavailable(pending.account === undefined ? UNAVAILABLE_COPY.generic : UNAVAILABLE_COPY.wakeExpired);
  // From the loader the visitor is in the workspace already; elsewhere the fallback is it.
  deps.navigate(fallback ?? getWorkspacePath());
}

/**
 * A link caught while this tab is already signed in (clicked inside the app): open it now, through
 * this session, when that session is on the link's server. Otherwise it is left waiting, untouched,
 * for the sign-in the landing page offers. True when it was answered here, either way.
 */
export async function resolveInPlaceWith(deps: RedirectDeps): Promise<boolean> {
  const pending: PendingRedirect | null = deps.peek();
  if (pending === null || !deps.ready() || !(await isForThisSession(deps, pending))) return false;
  const server: string | null = await deps.sessionServer();
  if (server === null || !sessionIsOnServer({ server_address: server }, pending.server)) return false;
  await resolvePendingRedirectWith(deps, null);
  return true;
}

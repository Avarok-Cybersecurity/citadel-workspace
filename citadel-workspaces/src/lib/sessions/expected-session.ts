/**
 * The session this tab may wait for while the in-page agent signs its kept sessions in again.
 *
 * The in-page agent dies with the page. The next one answers before its sessions are back
 * (kept_sessions/restore.rs signs each in on its own task) and tells nobody when they are, so an
 * answer without this session means "not yet" -- unless it was signed out. The agent says so for
 * a session its server ended (`signed_out`); for one the person signed out or removed, this
 * browser's stored record of the account is gone.
 */
import type { TabUserContext } from '@/lib/tab-context';
import type { StoredSession } from '@/types/session-types';
import type { RetryOptions } from '@/lib/utils/retry-utils';

export interface ExpectedSession {
  cid: bigint;
  username: string;
  server: string;
}

/**
 * How long "not yet" lasts: asked again after 250 ms, 500 ms, 1 s, 2 s, then every 4 s, about 24 s
 * in all. A kept session is usually back within half a second.
 */
export const KEPT_SESSION_RETRY: Readonly<Required<Pick<RetryOptions, 'maxAttempts' | 'baseDelayMs' | 'maxDelayMs'>>> = {
  maxAttempts: 10,
  baseDelayMs: 250,
  maxDelayMs: 4000,
};

/**
 * The ask after which an account this device has a key of its own for signs in with it, unasked
 * (device-pairing/return-with-own-key.ts): about 1.75 s in. Not sooner, because the agent may be
 * bringing a kept session of the same account back, and both must not sign in at once.
 */
export const OWN_KEY_AFTER: number = 4;

/**
 * `stored` is this browser's records, or null when they could not be read, which is no sign of a
 * sign-out. A tab that remembers no account (a reopened installed app) may wait for the only one
 * kept; with several, the choice is the person's (pick-session-to-claim.ts).
 */
export function expectedSession(selection: TabUserContext | null, stored: readonly StoredSession[] | null): ExpectedSession | null {
  if (selection?.selectedCid && selection.selectedUsername) {
    const { selectedCid: cid, selectedUsername: username, selectedServerAddress } = selection;
    const record: StoredSession | undefined = stored?.find((s: StoredSession) => s.cid === cid || s.username === username);
    if (stored !== null && record === undefined) return null;
    return { cid, username, server: record?.serverAddress || selectedServerAddress || '' };
  }
  const only: StoredSession | undefined = stored?.length === 1 ? stored[0] : undefined;
  return only?.cid ? { cid: only.cid, username: only.username, server: only.serverAddress } : null;
}

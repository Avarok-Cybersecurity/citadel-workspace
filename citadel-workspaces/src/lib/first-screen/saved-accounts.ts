/**
 * The saved accounts the first screen lists beside the live sessions: the ones the agent holds no
 * session for. Saved is not signed in, and unknown is not signed out, so the state is only named
 * once the agent has answered. Pure: both lists are the caller's.
 */
import { dialledHost, sessionIsOnServer } from '@/lib/sessions/same-server';

export interface SavedAccountCard {
  readonly username: string;
  /** The server as a person reads it: a host, not the URL the agent dialled. */
  readonly server: string;
  /** Their name as last saved, or the username. */
  readonly person: string;
  /** 'out' once the agent has said it holds no session for it; null while it has not answered. */
  readonly state: 'out' | null;
}

interface Saved { readonly username: string; readonly serverAddress: string; readonly fullName: string }
type Live = Parameters<typeof sessionIsOnServer>[0] & { readonly username: string };

export function savedButNotLive(saved: readonly Saved[], live: readonly Live[], answered: boolean): SavedAccountCard[] {
  return saved
    .filter((account: Saved): boolean => !live.some((session: Live): boolean => session.username === account.username && sessionIsOnServer(session, account.serverAddress)))
    .map((account: Saved): SavedAccountCard => ({
      username: account.username,
      server: dialledHost(account.serverAddress),
      person: account.fullName || account.username,
      state: answered ? 'out' : null,
    }));
}

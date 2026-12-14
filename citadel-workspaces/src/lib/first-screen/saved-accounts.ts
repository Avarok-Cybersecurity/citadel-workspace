/**
 * The accounts the first screen lists beside the live sessions: the ones the agent holds no session
 * for, from the page's saved list and from the agent's own accounts. Saved is not signed in, and
 * unknown is not signed out, so the state is only named once the agent has answered. Pure: every
 * list is the caller's.
 */
import { dialledHost, sameAddress, sessionIsOnServer } from '@/lib/sessions/same-server';
import type { AgentAccount } from '@/lib/admission/account-servers';

export interface SavedAccountCard {
  readonly username: string;
  /** The server as a person reads it: a host, not the URL the agent dialled. */
  readonly server: string;
  /** Their name as last saved, or the username. */
  readonly person: string;
  /** The workspace's own name, where this device remembers it from a sign-in; null where it does not. */
  readonly workspace: string | null;
  /** 'out' once the agent has said it holds no session for it; null while it has not answered. */
  readonly state: 'out' | null;
}

interface Saved { readonly username: string; readonly serverAddress: string; readonly fullName: string; readonly workspaceName?: string }

/** A remembered name, or null: an empty one is not a name. */
export function rememberedWorkspace(account: Pick<Saved, 'workspaceName'> | undefined): string | null {
  const name: string = account?.workspaceName?.trim() ?? '';
  return name === '' ? null : name;
}
type Live = Parameters<typeof sessionIsOnServer>[0] & { readonly username: string };

export function savedButNotLive(saved: readonly Saved[], live: readonly Live[], answered: boolean): SavedAccountCard[] {
  return saved
    .filter((account: Saved): boolean => !live.some((session: Live): boolean => session.username === account.username && sessionIsOnServer(session, account.serverAddress)))
    .map((account: Saved): SavedAccountCard => ({
      username: account.username,
      server: dialledHost(account.serverAddress),
      person: account.fullName || account.username,
      workspace: rememberedWorkspace(account),
      state: answered ? 'out' : null,
    }));
}

/**
 * Every signed-out card: the saved accounts with no live session, then the agent's accounts with
 * neither a live session nor a saved record. Signing out from the page drops the account from the
 * saved list (that list is what reconnects), and an account signed in elsewhere was never on it; the
 * agent still holds both, as the menu bar shows. An agent account with no recorded host is left out:
 * its card's sign-in would have no server to name.
 */
export function signedOutCards(saved: readonly Saved[], agent: readonly AgentAccount[], live: readonly Live[], answered: boolean): SavedAccountCard[] {
  const listed: SavedAccountCard[] = savedButNotLive(saved, live, answered);
  const covered = (username: string, server: string): boolean =>
    live.some((session: Live): boolean => session.username === username && sessionIsOnServer(session, server))
    || saved.some((account: Saved): boolean => account.username === username && sameAddress(account.serverAddress, server));
  const fromAgent: SavedAccountCard[] = agent.flatMap((account: AgentAccount): SavedAccountCard[] => (
    account.server === null || covered(account.username, account.server) ? [] : [{
      username: account.username, server: dialledHost(account.server), person: account.fullName || account.username, workspace: null, state: answered ? 'out' : null,
    }]));
  return [...listed, ...fromAgent];
}

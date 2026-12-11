/**
 * The sign-in form joins a session the agent already has open, instead of taking it.
 *
 * A Connect for a live account proves the password and then MOVES the session: the window it
 * was open in goes on showing a workspace it no longer receives. So the form asks the agent
 * first, and where the account is live on the server being signed in to, it joins it
 * (attach-session.ts) and both windows keep working. "Move it here instead" is still a Connect.
 *
 * Only a session the agent reports as live: an agent that does not say so is older than
 * joining, and one that is reconnecting is for the Connect to answer.
 */
import type { SessionInformation } from 'citadel-workspace-client-ts';
import { sessionIsOnServer } from './same-server';
import { isGoneFromTheAgent } from './claim-session';
import type { JoinProof } from './attach-session';

export interface JoinLiveDeps {
  sessions: () => Promise<{ ok: boolean; sessions: SessionInformation[] }>;
  join: (cid: bigint, proof: JoinProof) => Promise<unknown>;
}

/** The session joined, or null when there is none to join and the sign-in goes on as a Connect. */
export async function joinLiveSession(
  deps: JoinLiveDeps, username: string, server: string, proof: JoinProof,
): Promise<SessionInformation | null> {
  const { ok, sessions } = await deps.sessions();
  if (!ok) return null;
  const live: SessionInformation | undefined = sessions.find((s: SessionInformation) =>
    s.username === username.trim() && s.status === 'live' && sessionIsOnServer(s, server));
  if (live === undefined) return null;
  try {
    await deps.join(live.cid, proof);
  } catch (error: unknown) {
    // Signed out since it was listed: there is nothing to join, and signing in opens it.
    if (isGoneFromTheAgent(error)) return null;
    throw new JoinRefused(error instanceof Error ? error.message : String(error));
  }
  return live;
}

/** The agent did not let this window join; the message is written for the person at the form. */
export class JoinRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JoinRefused';
  }
}

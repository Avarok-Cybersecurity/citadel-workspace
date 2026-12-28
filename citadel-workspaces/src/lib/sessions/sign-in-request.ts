/**
 * Why a sign-in form is opening for an account, and what it is told.
 *
 * Two different situations reached the same `signInAs(username)`: an account live
 * in another browser window (offered "open here too", or moved with the password),
 * and an account the agent no longer holds at all (signed out, deleted elsewhere,
 * or ended by an agent restart). The second was sent to the first's flow -- whose
 * attach the agent refuses with "Session <cid> not found" -- or, from the switcher,
 * claimed by a stale CID with the same raw refusal as the only explanation.
 */
import { dialledHost } from './same-server';

export type SignInRequest =
  /** Live on another localhost connection: join it here, or move it with the password. */
  | { readonly kind: 'held-elsewhere'; readonly username: string }
  /** Straight to the sign-in form, which says why. `signed-out`: the agent holds no session for it. */
  | {
    /** `still-signed-in`: the agent has the session and no window does; this browser cannot show it may open it. */
    readonly kind: 'signed-out' | 'still-signed-in'; readonly username: string; readonly notice: string;
    /** The server it is on, from the stored record or the agent; null when neither says. The sign-in is scoped to it. */
    readonly server: string | null;
  };

export type DirectSignIn = Extract<SignInRequest, { notice: string }>;

export function heldElsewhereSignIn(username: string): SignInRequest {
  return { kind: 'held-elsewhere', username };
}

function directSignIn(kind: DirectSignIn['kind'], username: string, serverAddress: string, why: string): DirectSignIn {
  const server: string | null = serverAddress.trim() === '' ? null : dialledHost(serverAddress);
  const where: string = server === null ? '' : ` on ${server}`;
  return { kind, username, server, notice: `${username}${where} ${why}` };
}

/** Sign-in for a session the agent has open and will give this browser only for a proof of the account. */
export function stillSignedInSignIn(username: string, serverAddress: string): DirectSignIn {
  return directSignIn('still-signed-in', username, serverAddress, "is still signed in. Confirm it's you to open it in this browser.");
}

/**
 * Sign-in for an account the agent does not hold. `serverAddress` is the stored
 * record's or the agent's, never a guess: an empty one (older records) is left out
 * of the notice rather than filled in.
 */
export function signedOutSignIn(username: string, serverAddress: string): DirectSignIn {
  return directSignIn('signed-out', username, serverAddress, 'is signed out. Enter the password to sign in again.');
}

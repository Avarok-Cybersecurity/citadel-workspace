/**
 * What an account the server signed out is called on screen. One copy of each
 * string, read by Manage Accounts, the landing notice and their tests.
 */
export const SIGNED_OUT_COPY: Readonly<{ status: string; signIn: string }> = {
  status: 'Signed out by the server — sign in again',
  signIn: 'Sign in',
};

/** The landing page's one-line notice for `usernames`, which is never empty. */
export function signedOutNotice(usernames: readonly string[]): string {
  const who: string = usernames.length === 1 ? usernames[0] : `${usernames.length} accounts (${usernames.join(', ')})`;
  return `${who} ${usernames.length === 1 ? 'was' : 'were'} signed out by the server. Sign in again from Manage accounts.`;
}

/**
 * Accounts the in-page agent cannot continue (`reason_code: no_web_endpoint`): made by the
 * installed agent over TCP, at a server that names no address a browser can reach. Kept, with
 * their resume credentials, for the installed agent; nothing for the person to do in the page.
 */
export function agentNeededNotice(usernames: readonly string[]): string {
  return usernames.length === 1
    ? `Start the Citadel Agent to continue this account: ${usernames[0]}.`
    : `Start the Citadel Agent to continue these accounts: ${usernames.join(', ')}.`;
}

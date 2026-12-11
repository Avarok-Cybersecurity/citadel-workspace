/**
 * What this browser's own agent last was to its accounts, kept across reloads so a page that
 * finds the installed agent running knows what it left behind:
 *
 * - `writer`: it ran the accounts last, so it has records and files the installed agent lacks.
 *   The page starts it once more and hands over, rather than begin on an agent without them.
 * - `standby`: the installed agent runs them, and this browser follows it, so that it can take
 *   over and so that the files it still keeps can be moved.
 * - `none`: it holds no account.
 *
 * Read before any agent runs, so it is the page's to keep; what the records and files are is the
 * agents' to say.
 */
export type BrowserAgentRole = 'none' | 'writer' | 'standby';

const KEY: string = 'citadel:browser-agent-role';

type RoleStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function browserAgentRole(storage: RoleStorage = localStorage): BrowserAgentRole {
  try {
    const kept: string | null = storage.getItem(KEY);
    return kept === 'writer' || kept === 'standby' ? kept : 'none';
  } catch {
    // A browser that refuses storage keeps no accounts either.
    return 'none';
  }
}

export function setBrowserAgentRole(role: BrowserAgentRole, storage: RoleStorage = localStorage): void {
  try {
    storage.setItem(KEY, role);
  } catch (error: unknown) {
    console.warn('This browser did not keep which agent runs its accounts.', error);
  }
}

const some = (list: unknown): boolean => Array.isArray(list) && list.length > 0;

/** Whether `message` from the in-page agent shows that it holds an account. */
export function showsAnAccount(message: unknown): boolean {
  if (typeof message !== 'object' || message === null) return false;
  if ('RegisterSuccess' in message || 'ConnectSuccess' in message) return true;
  const sessions: unknown = (message as Record<string, unknown>).GetSessionsResponse;
  if (typeof sessions !== 'object' || sessions === null) return false;
  const { sessions: open, signed_out } = sessions as Record<string, unknown>;
  return some(open) || some(signed_out);
}

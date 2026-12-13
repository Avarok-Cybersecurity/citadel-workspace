/**
 * What the first screen asks the agent beyond its sessions and the saved list: whether the page has
 * reached an agent yet, and the accounts the agent stores (GetAccountInformation: every account,
 * signed in or not, the menu bar's list). The I/O behind use-first-screen-accounts.ts.
 */
import { connectionManager } from '@/lib/connection';
import type { AgentAccount } from '@/lib/admission/account-servers';

export interface FirstScreenAgent {
  /** The page's connection to an agent has been set up, or has given up trying. */
  reached: () => boolean;
  whenReached: () => Promise<void>;
  accounts: () => Promise<AgentAccount[]>;
}

export const FIRST_SCREEN_AGENT: FirstScreenAgent = {
  reached: (): boolean => connectionManager.initialized,
  whenReached: (): Promise<void> => connectionManager.waitForReady(),
  // Loaded when asked, as the connection layer loads them (lib/connection/io.ts agentAccounts).
  accounts: async (): Promise<AgentAccount[]> => {
    const [{ askStoredAccounts }, { readAgentAccounts }] = await Promise.all([import('@/lib/stored-accounts'), import('@/lib/admission/account-servers')]);
    return askStoredAccounts(readAgentAccounts);
  },
};

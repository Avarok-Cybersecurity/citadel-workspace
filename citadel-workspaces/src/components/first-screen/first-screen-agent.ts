/**
 * What the first screen asks the agent beyond its sessions and the saved list: whether the page has
 * reached an agent yet, and the accounts the agent stores (GetAccountInformation: every account,
 * signed in or not, the menu bar's list). The I/O behind use-first-screen-accounts.ts.
 */
import { connectionManager } from '@/lib/connection';
import type { AgentAccount } from '@/lib/admission/account-servers';
import { askAgentAccounts } from '@/lib/accounts/agent-accounts';

export interface FirstScreenAgent {
  /** The page's connection to an agent has been set up, or has given up trying. */
  reached: () => boolean;
  whenReached: () => Promise<void>;
  accounts: () => Promise<AgentAccount[]>;
}

export const FIRST_SCREEN_AGENT: FirstScreenAgent = {
  reached: (): boolean => connectionManager.initialized,
  whenReached: (): Promise<void> => connectionManager.waitForReady(),
  accounts: askAgentAccounts,
};

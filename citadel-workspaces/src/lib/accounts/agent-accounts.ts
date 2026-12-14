/**
 * The accounts the agent stores (GetAccountInformation: every account, signed in or not; the menu
 * bar's list), loaded when asked as the connection layer loads them (lib/connection/io.ts).
 */
import type { AgentAccount } from '@/lib/admission/account-servers';

export async function askAgentAccounts(): Promise<AgentAccount[]> {
  const [{ askStoredAccounts }, { readAgentAccounts }] = await Promise.all([import('@/lib/stored-accounts'), import('@/lib/admission/account-servers')]);
  return askStoredAccounts(readAgentAccounts);
}

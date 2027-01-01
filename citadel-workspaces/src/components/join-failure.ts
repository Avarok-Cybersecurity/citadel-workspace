/** What a registration that failed tells the person, kept on the form until the next attempt. */
import { browserAsksIfMissing, noWorkspaceAt } from '@/lib/admission/missing-workspace';
import { getErrorTitle, getUserFriendlyErrorMessage } from '@/lib/error-messages';
import { describeFailure } from '@/lib/failure-message';
import { serverPasswordMismatchMessage } from '@/lib/server-password-error';
import { UsernameHeldElsewhere } from '@/lib/sessions/known-accounts';

export interface JoinFailure {
  readonly title: string;
  readonly description: string;
  /** What has to change before another attempt could succeed; null when the same one could. */
  readonly change: 'username' | 'address-step' | null;
}

export async function joinFailureOf(error: unknown, serverAddress: string, sentServerPassword: boolean): Promise<JoinFailure> {
  if (error instanceof UsernameHeldElsewhere) return { title: 'Username already on this device', description: error.message, change: 'username' };
  const wrongServerPassword: string | null = serverPasswordMismatchMessage(describeFailure(error, ''), sentServerPassword);
  if (wrongServerPassword !== null) return { title: 'Wrong server password', description: wrongServerPassword, change: 'address-step' };
  if (await browserAsksIfMissing(serverAddress)?.() === true) return { title: 'No such workspace', description: noWorkspaceAt(serverAddress), change: 'address-step' };
  return { title: getErrorTitle(error), description: getUserFriendlyErrorMessage(error), change: null };
}

/** What a person is told when the installed agent did not take the accounts, and this browser runs them. */
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '../recovery-route/recovery';
import { handoverFailureText } from '../mobile-onboarding/installed-agent-handover';

export function saysTheBrowserKeepsTheAccounts(error: unknown): void {
  console.error('Handing over to the installed agent failed; this browser keeps the account.', error);
  // Acknowledging is the toast closing itself: the page has nothing more to undo.
  recoveryToast(recovery('session.handover-not-done', { dismiss: (): void => undefined }), { title: 'The Citadel Agent did not take over', description: handoverFailureText(error) });
}

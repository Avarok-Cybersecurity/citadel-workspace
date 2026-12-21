/**
 * A small, non-blocking line on the landing page naming the accounts the server
 * signed out while no page was open. Signing in again happens in Manage Accounts.
 *
 * An account the in-page agent cannot reach (`no_web_endpoint`) was not signed out: it lives on
 * in the installed agent, which is what the person needs. Its line says so and offers the
 * download; no spinner, no redirect, and its resume credential stays where it is.
 */
import { Link } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import type { SignedOutSession } from 'citadel-workspace-client-ts';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { HOT_ATTENTION, HotButton, type SettledStore } from '@/components/ui/hot-button';
import routePaths from '@/app-route-paths.json';
import { agentNeededNotice, signedOutNotice } from './signed-out-copy';
import { useSignedOutAccounts } from './use-signed-out-accounts';

export const AGENT_NEEDED_DOWNLOAD_ID: string = 'signed-out-agent-download';
// Sized in px: the root font is 14px, so rem sizes would fall short of a 44px target.
const TARGET: string = 'inline-flex min-h-[44px] items-center rounded-md px-3 font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const usernames = (accounts: readonly SignedOutSession[]): string[] => accounts.map((a: SignedOutSession): string => a.username);

/**
 * `onCards`: the usernames whose first-screen card already says "Signed out" and is the way back
 * in. One sign-out is said once, so the line names only the others.
 */
export function SignedOutNotice({ store, onCards }: { store: SettledStore; onCards: ReadonlySet<string> }): JSX.Element {
  const accounts: SignedOutSession[] = useSignedOutAccounts();
  const needAgent: SignedOutSession[] = accounts.filter((a: SignedOutSession): boolean => a.reason_code === 'no_web_endpoint');
  const signedOut: SignedOutSession[] = accounts.filter((a: SignedOutSession): boolean => a.reason_code !== 'no_web_endpoint' && !onCards.has(a.username));
  return (
    <>
      {signedOut.length > 0 && (
        <p role="status" data-testid="signed-out-notice" className="mt-4 flex items-start gap-2 text-sm text-warning-emphasis">
          <LogOut className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{signedOutNotice(usernames(signedOut))}</span>
        </p>
      )}
      {needAgent.length > 0 && (
        <div role="status" data-testid="agent-needed-notice" className="mt-4 flex flex-wrap items-center gap-2 text-sm text-foreground">
          <span>{agentNeededNotice(usernames(needAgent))}</span>
          <HotButton id={AGENT_NEEDED_DOWNLOAD_ID} store={store} detectionEvent="hover" asChild={true} defaultState="text-foreground" mutatedState={HOT_ATTENTION} className={TARGET}>
            <Link to={routePaths.agent} data-testid="agent-needed-download">{AGENT_SETUP_COPY.downloadHeading}</Link>
          </HotButton>
        </div>
      )}
    </>
  );
}

/**
 * "Welcome back": one card for each account this device knows, with its state. A session the agent
 * holds opens in one tap; a saved account it holds none for goes to its sign-in.
 *
 * The live sessions were a strip of chips fixed across the top of the page ("Active Sessions"),
 * and the saved accounts were behind "Manage Accounts". They are one list now, in the page.
 */
import { OrphanSessionIcon } from '@/components/OrphanSessionIcon';
import { DisconnectConfirmModal } from '@/components/DisconnectConfirmModal';
import { DisconnectLoadingModal } from '@/components/LoadingModal';
import { LazyTakeoverSignIn as TakeoverSignIn } from '@/components/LazyTakeoverSignIn';
import { cn } from '@/lib/utils';
import type { SavedAccountCard } from '@/lib/first-screen/saved-accounts';
import { AccountCardFace, CARD_BOX, CARD_CONTROL } from './AccountCardFace';
import { ACCOUNT_LIST } from './account-list';
import type { FirstScreenAccounts } from './use-first-screen-accounts';

interface WelcomeBackProps {
  accounts: FirstScreenAccounts;
  /** Sign in to a saved account: the page's own sign-in, starting with its name and server. */
  onSignIn: (username: string, server: string) => void;
}

export function WelcomeBack({ accounts, onSignIn }: WelcomeBackProps): JSX.Element {
  const { live, saved, personOf, workspaceOf } = accounts;
  return (
    <>
      {/* The testids are the strip's: specs and helpers find a session's card where they found its chip. */}
      <div data-testid="previous-sessions-navbar">
      <ul className={ACCOUNT_LIST} aria-label="Your accounts" data-testid="sessions-scroll-container">
        {live.sessions.map((session) => (
          <li key={session.cid?.toString()}>
            <OrphanSessionIcon
              session={session}
              workspaceName={session.workspaceName}
              workspace={workspaceOf(session.username, session.server_host ?? session.server_address)}
              person={personOf(session.username, session.server_host ?? session.server_address)}
              onNavigate={() => { void live.handleNavigate(session); }}
              onDisconnect={() => live.handleDisconnect(session)}
              shouldGlow={live.glowingSessionCid === session.cid}
              unreadCount={live.notificationCounts.get(session.cid?.toString() ?? '') || 0}
            />
          </li>
        ))}
        {saved.map((account: SavedAccountCard) => (
          <li key={`${account.server}/${account.username}`}>
            {/* Named with what the card shows first, then what pressing it does. */}
            <button type="button" className={cn(CARD_BOX, CARD_CONTROL)} onClick={(): void => onSignIn(account.username, account.server)} aria-label={`${account.workspace === null ? '' : `${account.workspace}, `}${account.server}, ${account.person}${account.state === 'out' ? ', signed out' : ''}: sign in`} data-testid={`saved-account-${account.username}`}>
              <AccountCardFace server={account.server} workspace={account.workspace} person={account.person} state={account.state} unread={0} />
            </button>
          </li>
        ))}
      </ul>
      </div>

      <TakeoverSignIn request={live.signInRequest} onClose={live.clearTakeover} />

      <DisconnectConfirmModal
        open={live.disconnectTarget !== null}
        onOpenChange={(open) => !open && live.setDisconnectTarget(null)}
        session={live.disconnectTarget?.session || null}
        workspaceName={live.disconnectTarget?.workspaceName || null}
        onConfirm={live.handleConfirmDisconnect}
      />

      <DisconnectLoadingModal
        open={live.loadingModal.open}
        status={live.loadingModal.status}
        workspaceName={live.loadingModal.workspaceName}
        errorMessage={live.loadingModal.errorMessage}
        onComplete={live.handleLoadingComplete}
        // The way out of a sign-out that has stalled. Closing the modal does
        // not abandon the request; it gives the app back.
        onCancel={live.handleLoadingComplete}
      />
    </>
  );
}

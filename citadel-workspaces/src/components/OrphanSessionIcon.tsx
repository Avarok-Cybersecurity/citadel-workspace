import { LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SessionInformation } from 'citadel-workspace-client-ts';
import { sessionHost } from '@/lib/sessions/same-server';
import { AccountCardFace, CARD_BOX, CARD_CONTROL } from '@/components/first-screen/AccountCardFace';

interface OrphanSessionIconProps {
  session: SessionInformation;
  workspaceName: string;
  /** The workspace's own name as this device last saw it; null when it never has. */
  workspace: string | null;
  /** Who you are there, as last saved; the username when nothing was. */
  person: string;
  onNavigate: () => void;
  onDisconnect: () => void;
  shouldGlow?: boolean;
  unreadCount?: number;
}

/**
 * A session the agent holds, as its card on the first screen: one tap opens it. It was a chip in a
 * strip across the top of the page; the card keeps the chip's addresses (`session-icon-`,
 * `session-button-`, `disconnect-button-`) with its sign-out beside it.
 */
export const OrphanSessionIcon = ({
  session,
  workspaceName,
  workspace,
  person,
  onNavigate,
  onDisconnect,
  shouldGlow = false,
  unreadCount = 0,
}: OrphanSessionIconProps): JSX.Element => {
  const displayName: string = session.username;

  return (
    <div
      className={cn(CARD_BOX, 'flex items-center', shouldGlow && 'border-primary-accent bg-primary-accent/10')}
      data-testid={`session-icon-${session.username}`}
      data-session-cid={session.cid}
    >
      <button type="button" onClick={onNavigate} className={CARD_CONTROL} title={`${displayName} - ${workspaceName}`} data-testid={`session-button-${session.username}`}>
        <AccountCardFace server={sessionHost(session)} workspace={workspace} person={person} state="in" unread={unreadCount} />
      </button>

      {/* Signing out, beside the card's own control and never on top of it, so reaching for one does not
          press the other; it asks before it does anything. A flat 44px, not rem: the root font is 14px. */}
      <button
        type="button"
        onClick={onDisconnect}
        className="mr-[8px] grid h-[44px] w-[44px] shrink-0 place-items-center rounded-[10px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Sign out of ${workspace ?? workspaceName} as ${person}`}
        title="Sign out"
        data-testid={`disconnect-button-${session.username}`}
      >
        <LogOut className="h-[16px] w-[16px]" aria-hidden="true" />
      </button>
    </div>
  );
};

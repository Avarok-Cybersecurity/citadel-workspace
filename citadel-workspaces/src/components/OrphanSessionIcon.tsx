import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SessionInformation } from 'citadel-workspace-client-ts';
import { sessionHost } from '@/lib/sessions/same-server';
import { ACCOUNT_CARD, AccountCardFace } from '@/components/first-screen/AccountCardFace';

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
 * `session-button-`, `disconnect-button-`) and its small sign-out control.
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
      className="relative group"
      data-testid={`session-icon-${session.username}`}
      data-session-cid={session.cid}
    >
      <button
        type="button"
        onClick={onNavigate}
        className={cn(ACCOUNT_CARD, "cursor-pointer", shouldGlow && "border-primary-accent bg-primary-accent/10")}
        title={`${displayName} - ${workspaceName}`}
        data-testid={`session-button-${session.username}`}
      >
        <AccountCardFace server={sessionHost(session)} workspace={workspace} person={person} state="in" unread={unreadCount} />
      </button>

      {/* Sign out of it: shown on hover and focus with a mouse, always with a finger. */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onDisconnect();
        }}
        className={cn(
          // The BUTTON is a real 24x24 box; the visible dot is the span inside.
          //
          // The previous version kept the button at w-4 and grew the hit area
          // with a ::before pseudo-element, and its comment said that made it
          // 24px. Measured live, it did not: the button was 14x14 and the
          // pseudo-element 19x19. Neither reaches the WCAG 2.2 target-size
          // floor, and Lighthouse -- which measures the element's own box --
          // failed it at exactly 14px. A fix whose comment names a number the
          // code never produced is worse than no fix: it reads as done.
          //
          // Explicit px rather than w-6, because the root font-size is 14px and
          // every rem-based Tailwind size lands smaller than its name: w-4 is
          // 14px here, and w-6 would be 21px -- still under the floor.
          "absolute -top-2 -right-2 w-[24px] h-[24px] rounded-full",
          // 44px where there is a finger, grown round the same dot.
          "coarse:-top-[18px] coarse:-right-[14px] coarse:h-[44px] coarse:w-[44px]",
          "flex items-center justify-center",
          "reveal-on-hover",
          "cursor-pointer",
          // group/x so the whole 24px target, not only the 14px dot, drives the
          // dot's border colour on hover -- otherwise the outer ring of the
          // target reacts to the pointer while the dot does not.
          "group/x text-muted-foreground hover:text-destructive"
        )}
        // Named for THIS session. Every one of them said "Disconnect from
        // workspace", so with three workspaces open a screen-reader user heard
        // three identical destructive buttons and could drop the wrong one.
        // The same fix, with the same reasoning, is already at the tab bar's
        // close button and the member list's row actions.
        aria-label={`Disconnect from ${workspaceName} as ${displayName}`}
        title={`Disconnect from ${workspaceName}`}
        data-testid={`disconnect-button-${session.username}`}
      >
        {/* The dot the user sees. Sized and bordered; the button around it is
            the target, which is why a thumb no longer lands on the session
            button underneath and switches workspaces instead. */}
        <span
          aria-hidden="true"
          className={cn(
            "w-[14px] h-[14px] rounded-full flex items-center justify-center",
            "bg-background border border-border",
            "group-hover/x:border-destructive/50"
          )}
        >
          <X className="w-2.5 h-2.5" />
        </span>
      </button>
    </div>
  );
};

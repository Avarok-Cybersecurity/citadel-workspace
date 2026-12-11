/**
 * What an account's card on the first screen shows: the workspace's mark and where it is, who you
 * are there, and whether you are signed in. One face for a live session's card and a saved
 * account's, so the two read as one list.
 *
 * The workspace is named by its server: its own name is not known until you are inside it.
 */
import { ArrowRight } from 'lucide-react';
import { getWorkspaceInitials } from '@/lib/workspace-metadata-service';

interface AccountCardFaceProps {
  /** The workspace's server, as a person reads it. */
  server: string;
  person: string;
  /** null while the agent has not said: nothing is claimed. */
  state: 'in' | 'out' | null;
  unread: number;
}

/** The card's own box: the whole of it is the control. 64px, 68px where there is a finger. */
export const ACCOUNT_CARD: string = 'flex w-full min-h-[64px] items-center gap-[12px] rounded-[14px] border border-border bg-card px-[14px] py-[12px] text-left text-foreground shadow-sm transition-colors hover:border-primary-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-[68px]';

export function AccountCardFace({ server, person, state, unread }: AccountCardFaceProps): JSX.Element {
  return (
    <>
      <span aria-hidden="true" className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[11px] bg-primary text-[14px] font-bold text-primary-foreground">{getWorkspaceInitials(server)}</span>
      <span className="flex min-w-0 flex-1 flex-col leading-[1.3]">
        <b className="truncate text-[15px] font-semibold">{server}</b>
        <span className="truncate text-[13px] text-muted-foreground">{person}</span>
      </span>
      {unread > 0 && (
        <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-destructive px-1 text-[12px] font-bold leading-none text-destructive-foreground">
          {unread > 9 ? '9+' : unread}<span className="sr-only"> unread</span>
        </span>
      )}
      {state !== null && (
        <span className="inline-flex shrink-0 items-center gap-[6px] text-[12px] font-semibold text-muted-foreground" data-account-state={state}>
          {state === 'in' && <i aria-hidden="true" className="h-[8px] w-[8px] rounded-full bg-success" />}
          {state === 'in' ? 'Signed in' : 'Signed out'}
        </span>
      )}
      <ArrowRight className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
    </>
  );
}

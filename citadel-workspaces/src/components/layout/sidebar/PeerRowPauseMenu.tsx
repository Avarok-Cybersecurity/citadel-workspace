/**
 * A peer row's connection menu: Pause or Resume.
 *
 * Always visible, never hover-revealed -- a hover-only control does not exist
 * on a touch screen. A sibling of the row's button, not a child: a button
 * inside a button is invalid and its clicks would also open the conversation.
 */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MoreVertical } from 'lucide-react';
import { PAUSE_COPY, pauseExplanation } from '@/lib/p2p-pause/pause-copy';
import type { PauseView } from '@/components/p2p/hooks/use-peer-pause';
import { cn } from '@/lib/utils';
import { ACTIONS_BOX, ACTIONS_ICON } from './sidebar-row-layout';

export interface PeerRowPause {
  status: PauseView;
  busy: boolean;
  onPause: () => void;
  onResume: () => void;
}

/** Pause or Resume, with what it means: the contact row's menu, and the member row's (MemberActionItems). */
export function PauseMenuItems({ displayName, pause }: { displayName: string; pause: PeerRowPause }): JSX.Element {
  const paused: boolean = pause.status === 'paused';
  const decided: boolean = pause.status === 'paused' || pause.status === 'active';
  return decided ? (
    <>
      <DropdownMenuItem disabled={pause.busy} onClick={paused ? pause.onResume : pause.onPause}>
        {paused ? PAUSE_COPY.resume : PAUSE_COPY.pause}
      </DropdownMenuItem>
      <p className="max-w-[16rem] px-2 pb-1.5 text-xs text-muted-foreground">
        {pauseExplanation(displayName, paused ? 'paused' : 'active')}
      </p>
    </>
  ) : (
    <DropdownMenuItem disabled>{pause.status === 'loading' ? 'Checking…' : PAUSE_COPY.unreadable}</DropdownMenuItem>
  );
}

export function PeerRowPauseMenu({ displayName, pause }: { displayName: string; pause: PeerRowPause }): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Connection options for ${displayName}`}
          data-testid={`peer-row-menu-${displayName}`}
          className={cn(ACTIONS_BOX, 'coarse:h-[44px] coarse:w-[44px] absolute right-0 top-1/2 flex -translate-y-1/2 items-center justify-center rounded text-foreground hover:bg-surface')}
        >
          <MoreVertical className={ACTIONS_ICON} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <PauseMenuItems displayName={displayName} pause={pause} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

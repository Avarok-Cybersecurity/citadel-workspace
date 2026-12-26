/**
 * A direct chat's header actions, the same three at every width: call, video call, and one "more"
 * menu holding the rest (shared files, the chat's Calendar, share, settings) as labelled,
 * finger-sized rows. On a phone the two call buttons are drawn only while a call can be placed (or
 * one is up): unusable, they took the room the name needs, and their reason is a tooltip a touch
 * screen never shows. The menu says the reason at every width.
 *
 * A desktop header once drew every one as an icon: six in a row, two of them greyed out until you
 * are registered peers. A phone had its own arrangement, with the video call inside the menu. Why a
 * call cannot be placed is on the disabled buttons' tooltip, which a touch screen never shows, so
 * the menu says it too.
 */
import { useState } from 'react';
import { CalendarDays, FolderOpen, MoreHorizontal, Settings, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CallEntryButtons, callUnavailableReason } from '@/components/call/CallEntryButtons';
import { ChatCalendarDialog, useCalendarSelf } from '@/components/calendar/chat/ChatCalendarButton';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';

/** Placing a call. During one the header is the call (CallHeaderStrip), so there is no leave here. */
export interface ChatHeaderCall {
  canCall: boolean;
  capability: { supported: boolean; reason?: string };
  onStartCall: (video: boolean) => void;
}

export interface ChatHeaderActionsProps {
  peerName: string;
  onSettingsClick: () => void;
  /** The storage you share with this peer; null until you are registered peers (shown disabled, with why). */
  onOpenFiles: (() => void) | null;
  onShare?: () => void;
  /** The chat's Calendar; omitted where not wired up. */
  calendar?: ChatPlace;
  call?: ChatHeaderCall;
}

const ICON: string = 'text-muted-foreground hover:text-foreground hover:bg-surface';
const ROW: string = 'min-h-[44px] gap-3';
const filesLabel = (peerName: string, open: boolean): string => (open ? `Files shared with ${peerName}` : 'Shared files, available once you are registered peers');

/** `onCalendar`: opens the chat's Calendar; null where there is none to open. */
function Actions({ peerName, onSettingsClick, onOpenFiles, onShare, call, onCalendar }: ChatHeaderActionsProps & { onCalendar: (() => void) | null }): JSX.Element {
  const noCall: string | null = call === undefined ? null : callUnavailableReason(peerName, call.canCall, call.capability);
  const phone: boolean = useIsMobile();
  return (
    // One group, so the header's justify-between separates exactly two things. 44px targets on a phone.
    <div className="flex shrink-0 items-center gap-1 max-md:gap-0 max-md:[&_button]:h-[44px] max-md:[&_button]:w-[44px]" data-testid="chat-header-actions">
      {call && !(phone && noCall !== null) && <CallEntryButtons targetName={peerName} canCall={call.canCall} capability={call.capability} onStartCall={call.onStartCall} video />}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="More chat actions" className={ICON} data-testid="chat-more-actions">
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[220px] max-w-[min(20rem,calc(100vw-1rem))]">
          {noCall !== null && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground" data-testid="chat-call-unavailable">Calls: {noCall}</DropdownMenuLabel>}
          <DropdownMenuItem className={ROW} disabled={onOpenFiles === null} onSelect={onOpenFiles ?? undefined} data-testid="chat-files-button" aria-label={filesLabel(peerName, onOpenFiles !== null)}>
            <FolderOpen className="h-5 w-5" aria-hidden="true" />{onOpenFiles === null ? 'Shared files (once registered)' : 'Shared files'}
          </DropdownMenuItem>
          {onCalendar !== null && (
            <DropdownMenuItem className={ROW} onSelect={onCalendar} data-testid="chat-calendar-button" aria-label={`Calendar for ${peerName}`}>
              <CalendarDays className="h-5 w-5" aria-hidden="true" />Calendar
            </DropdownMenuItem>
          )}
          {onShare && (
            <DropdownMenuItem className={ROW} onSelect={onShare} data-testid="chat-share-button" aria-label={`Share the chat with ${peerName}`}>
              <Share2 className="h-5 w-5" aria-hidden="true" />Share chat
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className={ROW} onSelect={onSettingsClick} data-testid="chat-settings-button" aria-label="Chat settings">
            <Settings className="h-5 w-5" aria-hidden="true" />Chat settings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** With the chat's Calendar: its row in the menu, and its dialog outside the menu, which closes as the dialog opens. */
function ActionsWithCalendar(props: ChatHeaderActionsProps & { calendar: ChatPlace }): JSX.Element {
  const me: string | null = useCalendarSelf();
  const [open, setOpen] = useState<boolean>(false);
  return (
    <>
      <Actions {...props} onCalendar={me === null ? null : (): void => setOpen(true)} />
      {me !== null && <ChatCalendarDialog chat={props.calendar} chatName={props.peerName} me={me} open={open} onOpenChange={setOpen} />}
    </>
  );
}

export function ChatHeaderActions(props: ChatHeaderActionsProps): JSX.Element {
  return props.calendar === undefined ? <Actions {...props} onCalendar={null} /> : <ActionsWithCalendar {...props} calendar={props.calendar} />;
}

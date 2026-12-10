/**
 * A direct chat's header actions: calls, the chat's Calendar, shared files, share and settings.
 *
 * A desktop header has room for every one as an icon. A phone's does not: six 40px icons beside
 * the avatar left the name about 60px, so the name truncated to "Ada …" and the status wrapped into
 * a four-line column that took a third of the screen (owner, iPhone, 2026-12). On a phone the audio
 * call stays one tap away and the rest, video included, fold into one menu of labelled, finger-sized rows.
 */
import { useState, type ReactNode } from 'react';
import { CalendarDays, FolderOpen, MoreHorizontal, Settings, Share2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CallEntryButtons, callUnavailableReason } from '@/components/call/CallEntryButtons';
import { ChatCalendarButton, ChatCalendarDialog, useCalendarSelf } from '@/components/calendar/chat/ChatCalendarButton';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';

export interface ChatHeaderCall {
  canCall: boolean;
  inCall: boolean;
  capability: { supported: boolean; reason?: string };
  onStartCall: (video: boolean) => void;
  onLeave: () => void;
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

function Calls({ peerName, call, video }: { peerName: string; call: ChatHeaderCall; video: boolean }): JSX.Element {
  return <CallEntryButtons targetName={peerName} canCall={call.canCall} inCall={call.inCall} capability={call.capability} onStartCall={call.onStartCall} onLeave={call.onLeave} video={video} />;
}

/** The phone's video call, a menu row: disabled with the same reason the header's call button gives; gone during a call. */
function VideoCallRow({ peerName, call }: { peerName: string; call: ChatHeaderCall }): JSX.Element | null {
  if (call.inCall) return null;
  const reason: string | null = callUnavailableReason(peerName, call.canCall, call.capability);
  return (
    <DropdownMenuItem className={ROW} disabled={reason !== null} onSelect={(): void => call.onStartCall(true)} data-testid="call-start-video" aria-label={`Start video call with ${peerName}`}>
      <Video className="h-5 w-5" aria-hidden="true" />{reason === null ? 'Video call' : `Video call (${reason})`}
    </DropdownMenuItem>
  );
}

/** Every action as an icon, in one group so the header's justify-between separates exactly two things. */
export function DesktopChatHeaderActions({ peerName, onSettingsClick, onOpenFiles, onShare, calendar, call }: ChatHeaderActionsProps): JSX.Element {
  return (
    <div className="flex shrink-0 items-center gap-1">
      {call && <Calls peerName={peerName} call={call} video />}
      {calendar && <ChatCalendarButton chat={calendar} chatName={peerName} />}
      {/* Disabled with the reason rather than hidden: the storage exists once you are registered peers. */}
      <Button variant="ghost" size="icon" onClick={onOpenFiles ?? undefined} disabled={onOpenFiles === null}
        aria-label={filesLabel(peerName, onOpenFiles !== null)}
        title={onOpenFiles === null ? 'Available once you are registered peers' : 'Open the files you share'}
        className={ICON} data-testid="chat-files-button">
        <FolderOpen className="h-5 w-5" aria-hidden="true" />
      </Button>
      {onShare && (
        <Button variant="ghost" size="icon" onClick={onShare} aria-label={`Share the chat with ${peerName}`} className={ICON} data-testid="chat-share-button">
          <Share2 className="h-5 w-5" aria-hidden="true" />
        </Button>
      )}
      <Button variant="ghost" size="icon" onClick={onSettingsClick} aria-label="Chat settings" className={ICON} data-testid="chat-settings-button">
        <Settings className="h-5 w-5" aria-hidden="true" />
      </Button>
    </div>
  );
}

/** The calls, then one menu holding the rest. The Calendar's dialog lives outside the menu, which closes as it opens. */
export function PhoneChatHeaderActions({ peerName, onSettingsClick, onOpenFiles, onShare, calendar, call, recent }: ChatHeaderActionsProps & { recent: ReactNode }): JSX.Element {
  const me: string | null = useCalendarSelf();
  const [calendarOpen, setCalendarOpen] = useState<boolean>(false);
  return (
    <div className="flex shrink-0 items-center [&_button]:h-[44px] [&_button]:w-[44px]">
      {call && <Calls peerName={peerName} call={call} video={false} />}
      {recent}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="More chat actions" className={`h-[44px] w-[44px] ${ICON}`} data-testid="chat-more-actions">
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[220px]">
          {call && <VideoCallRow peerName={peerName} call={call} />}
          {calendar && me !== null && (
            <DropdownMenuItem className={ROW} onSelect={(): void => setCalendarOpen(true)} data-testid="chat-calendar-button" aria-label={`Calendar for ${peerName}`}>
              <CalendarDays className="h-5 w-5" aria-hidden="true" />Calendar
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className={ROW} disabled={onOpenFiles === null} onSelect={onOpenFiles ?? undefined} data-testid="chat-files-button" aria-label={filesLabel(peerName, onOpenFiles !== null)}>
            <FolderOpen className="h-5 w-5" aria-hidden="true" />{onOpenFiles === null ? 'Shared files (once registered)' : 'Shared files'}
          </DropdownMenuItem>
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
      {calendar && me !== null && <ChatCalendarDialog chat={calendar} chatName={peerName} me={me} open={calendarOpen} onOpenChange={setCalendarOpen} />}
    </div>
  );
}

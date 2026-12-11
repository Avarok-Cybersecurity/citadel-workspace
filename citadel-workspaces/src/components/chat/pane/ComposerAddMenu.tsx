/**
 * The one "+" beside the message box: send a file, choose how the message is written (Text,
 * Markdown, Live Doc), and what was opened in this chat. Three buttons stood there (attach, formats,
 * recent) and a row of formats under the box. The format in use is a checked row of the menu, and
 * the button itself says and shows it while it is anything but Text. What was opened here is a branch
 * of the menu where there is room beside it; on a phone, where a branch's rows ran off the screen, it
 * is rows of the menu itself.
 */
import { Code2, FileText, History, Paperclip, Plus, Type, type LucideIcon } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useIsMobile } from '@/hooks/use-mobile';
import type { MessageType } from '@/types/message-protocol';
import { RecentRows, type RecentMenuProps } from './recent/RecentMenu';

/** The kinds a person writes; the other message types are the app's own (a transfer, a notice). */
type Written = Extract<MessageType, 'text' | 'markdown' | 'live_document'>;
const FORMATS: Record<Written, { label: string; icon: LucideIcon; address: { 'data-testid': string } }> = {
  text: { label: 'Text', icon: Type, address: { 'data-testid': 'message-type-text' } },
  markdown: { label: 'Markdown', icon: Code2, address: { 'data-testid': 'message-type-markdown' } },
  live_document: { label: 'Live Doc', icon: FileText, address: { 'data-testid': 'message-type-live-doc' } },
};

interface ComposerAddMenuProps {
  /** Null where the conversation carries no files. */
  file: { onClick: () => void; disabled: boolean; title: string; describedBy: string | undefined } | null;
  offered: readonly MessageType[];
  messageType: MessageType;
  onMessageTypeChange: (type: MessageType) => void;
  /** The chat's Recent list, where no header carries it; null otherwise. */
  recent: RecentMenuProps | null;
}

const ROW: string = 'min-h-[44px] cursor-pointer gap-3';

export function ComposerAddMenu({ file, offered, messageType, onMessageTypeChange, recent }: ComposerAddMenuProps): JSX.Element | null {
  const phone: boolean = useIsMobile();
  const formats: boolean = offered.length > 1;
  if (file === null && !formats && recent === null) return null;
  const written = (type: MessageType): type is Written => type in FORMATS;
  const on: { label: string; icon: LucideIcon } | null = messageType === 'text' || !written(messageType) ? null : FORMATS[messageType];
  const Glyph: LucideIcon = on?.icon ?? Plus;
  return (
    <DropdownMenu modal={false} onOpenChange={(open: boolean): void => { if (open && phone && recent !== null) recent.onOpenMenu(); }}>
      <DropdownMenuTrigger asChild>
        <button
          type="button" aria-label={on === null ? 'Add to the message' : `Add to the message. ${on.label} is on`} title="Add to the message" data-testid="composer-add" data-format={messageType}
          className={`inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on === null ? 'text-muted-foreground' : 'bg-foreground/10 text-foreground'}`}
        >
          <Glyph className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="max-h-[min(32rem,var(--radix-dropdown-menu-content-available-height))] min-w-[220px] max-w-[calc(100vw-16px)] overflow-y-auto">
        {file !== null && (
          <DropdownMenuItem className={ROW} disabled={file.disabled} onSelect={file.onClick} title={file.title} aria-describedby={file.describedBy} data-testid="p2p-send-file">
            <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />Send a file
          </DropdownMenuItem>
        )}
        {formats && (
          <>
            {file !== null && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Write as</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={messageType} onValueChange={(next: string): void => onMessageTypeChange(next as MessageType)}>
              {offered.filter(written).map((type: Written): JSX.Element => {
                const Icon: LucideIcon = FORMATS[type].icon;
                return (
                  <DropdownMenuRadioItem key={type} value={type} className={ROW} {...FORMATS[type].address}>
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{FORMATS[type].label}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </>
        )}
        {recent !== null && phone && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup aria-labelledby="composer-recent-label" data-testid="chat-recent-menu">
              <DropdownMenuLabel id="composer-recent-label" className="text-xs font-medium text-muted-foreground" data-testid="chat-recent">Recent in this chat</DropdownMenuLabel>
              <RecentRows {...recent} />
            </DropdownMenuGroup>
          </>
        )}
        {recent !== null && !phone && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub onOpenChange={(open: boolean): void => { if (open) recent.onOpenMenu(); }}>
              <DropdownMenuSubTrigger className={ROW} data-testid="chat-recent"><History className="h-4 w-4 shrink-0" aria-hidden="true" />Recent in this chat</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-[min(20rem,calc(100vw-1rem))] max-h-[min(24rem,70vh)] overflow-y-auto" data-testid="chat-recent-menu">
                <RecentRows {...recent} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The chat header's way into the chat's Calendar: a button that opens it over the conversation,
 * on the chat (ChatCalendar.tsx, loaded only when opened). A chat without a Calendar opens on the
 * way to add one there.
 */
import { lazy, Suspense, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import '../calendar.css';

const ChatCalendar: React.LazyExoticComponent<(props: { chat: ChatPlace; me: string; narrow: boolean }) => JSX.Element> = lazy(() => import('./ChatCalendar'));

interface ChatCalendarButtonProps {
  readonly chat: ChatPlace;
  /** What the chat is called, for the window's title. */
  readonly chatName: string;
}

/** Who is signed in, which a chat's Calendar opens as; null while unknown (nothing to open yet). */
export function useCalendarSelf(): string | null {
  const { state } = useWorkspace();
  return state.currentUser?.username ?? null;
}

interface ChatCalendarDialogProps extends ChatCalendarButtonProps {
  readonly me: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** The chat's Calendar over the conversation, opened by whoever holds `open` (the header's button, or a menu row). */
export function ChatCalendarDialog({ chat, chatName, me, open, onOpenChange }: ChatCalendarDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[calc(var(--app-height,100dvh)*0.9)] max-w-[1100px] flex-col gap-0 overflow-hidden p-0" aria-describedby={undefined} data-testid="chat-calendar">
        <DialogTitle className="border-b border-border px-[16px] py-[14px] pr-[56px] text-base font-semibold">Calendar · {chatName}</DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {open && (
            <Suspense fallback={<p role="status" className="m-[16px] text-sm text-muted-foreground">Opening this chat’s Calendar…</p>}>
              <ChatCalendar chat={chat} me={me} narrow={false} />
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ChatCalendarButton({ chat, chatName }: ChatCalendarButtonProps): JSX.Element | null {
  const me: string | null = useCalendarSelf();
  const [open, setOpen] = useState<boolean>(false);
  if (me === null) return null;
  return (
    <>
      <Button variant="ghost" size="icon" onClick={(): void => setOpen(true)} aria-label={`Calendar for ${chatName}`} title="Open this chat’s Calendar"
        aria-haspopup="dialog" className="text-muted-foreground hover:text-foreground hover:bg-surface" data-testid="chat-calendar-button">
        <CalendarDays className="h-5 w-5" aria-hidden="true" />
      </Button>
      <ChatCalendarDialog chat={chat} chatName={chatName} me={me} open={open} onOpenChange={setOpen} />
    </>
  );
}

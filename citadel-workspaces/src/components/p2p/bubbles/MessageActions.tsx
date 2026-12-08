/**
 * A message's actions (reply, edit, delete, react, copy) and the way to reach them.
 *
 * With a mouse: the ⋮ beside the bubble, revealed on hover or focus. On a touchscreen a ⋮ beside
 * every bubble cost each message a column of its width and drew a stack of dots down the screen
 * (owner, iPhone, 2026-12), so there it is hidden until asked for: a long press on the bubble opens
 * the menu (the gesture every phone messenger uses), and a tap on the bubble shows its ⋮, so the
 * actions are discoverable without knowing the gesture.
 */
import { useCallback, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Copy, MoreVertical } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';

/** How long a press holds before it is a long press, and how far a finger may drift (a scroll) meanwhile. */
export const LONG_PRESS_MS: number = 450;
const DRIFT_PX: number = 10;

interface PressStart { readonly x: number; readonly y: number; readonly timer: ReturnType<typeof setTimeout> }

export interface MessageActionsBinding {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** The ⋮ is drawn on a touchscreen (tapped, or its menu is open). */
  readonly shown: boolean;
  /** Spread on the bubble: long press opens the menu, a tap shows the ⋮. */
  readonly bubbleHandlers: {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onContextMenu: (e: React.MouseEvent) => void;
    onClick: () => void;
  };
}

export function useMessageActions(): MessageActionsBinding {
  const [open, setOpenState] = useState<boolean>(false);
  const [tapped, setTapped] = useState<boolean>(false);
  const press: MutableRefObject<PressStart | null> = useRef<PressStart | null>(null);
  const longPressed: MutableRefObject<boolean> = useRef<boolean>(false);
  const clear: () => void = useCallback((): void => {
    if (press.current !== null) clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  const setOpen: (next: boolean) => void = useCallback((next: boolean): void => {
    setOpenState(next);
    if (!next) setTapped(false);
  }, []);
  const bubbleHandlers: MessageActionsBinding['bubbleHandlers'] = {
    onPointerDown: (e: React.PointerEvent): void => {
      if (e.pointerType !== 'touch') return;
      clear();
      longPressed.current = false;
      press.current = { x: e.clientX, y: e.clientY, timer: setTimeout((): void => { longPressed.current = true; press.current = null; setOpenState(true); }, LONG_PRESS_MS) };
    },
    onPointerMove: (e: React.PointerEvent): void => {
      const start: PressStart | null = press.current;
      if (start !== null && Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRIFT_PX) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    // Android sends a long press as a context menu; iOS does not, hence the timer as well.
    onContextMenu: (e: React.MouseEvent): void => {
      if (!matchMedia('(pointer: coarse)').matches) return;
      e.preventDefault();
      setOpenState(true);
    },
    onClick: (): void => {
      if (longPressed.current) { longPressed.current = false; return; }
      setTapped((t: boolean): boolean => !t);
    },
  };
  return { open, setOpen, shown: tapped || open, bubbleHandlers };
}

/** Bubble text a long press would otherwise have selected (the press is the menu's now). */
export const BUBBLE_PRESSABLE: string = '[@media(pointer:coarse)]:select-none [@media(pointer:coarse)]:[-webkit-touch-callout:none]';

interface MessageActionsProps {
  readonly binding: MessageActionsBinding;
  readonly isOwn: boolean;
  /** The words a Copy item puts on the clipboard; null where the message has none to copy. */
  readonly copyText: string | null;
  readonly onCloseAutoFocus: (e: Event) => void;
  /** The message's own items: reply, edit, delete, reactions. */
  readonly children: ReactNode;
}

/** The browser may refuse the clipboard (no permission, or not from a gesture it counts): say so, and offer it again. */
function copyMessage(text: string): void {
  navigator.clipboard.writeText(text).catch((): void => {
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { copyMessage(text); } }), {
      title: 'Could not copy the message',
      description: 'The browser refused the clipboard. Try again.',
    });
  });
}

export function MessageActions({ binding, isOwn, copyText, onCloseAutoFocus, children }: MessageActionsProps): JSX.Element {
  const touchHidden: string = binding.shown ? '' : '[@media(pointer:coarse)]:hidden';
  return (
    <div className={`reveal-on-hover flex-shrink-0 self-center ${touchHidden}`}>
      <DropdownMenu open={binding.open} onOpenChange={binding.setOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="tap-target h-6 w-6 [@media(pointer:coarse)]:h-[44px] [@media(pointer:coarse)]:w-[44px]" aria-label="Message actions">
            <MoreVertical className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={isOwn ? 'start' : 'end'} onCloseAutoFocus={onCloseAutoFocus}>
          {copyText !== null && (
            <DropdownMenuItem onClick={(): void => copyMessage(copyText)} className="[@media(pointer:coarse)]:min-h-[44px]">
              <Copy className="h-4 w-4 mr-2" aria-hidden="true" />
              Copy text
            </DropdownMenuItem>
          )}
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

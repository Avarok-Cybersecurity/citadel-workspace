/**
 * A message bubble's context menu, and the four ways to open it: right-click, a long press on
 * touch, the Menu key or Shift+F10 on the focused message, and the "Message actions" button.
 *
 * The app's one context-menu primitive (components/ui/context-menu, Radix) for all of them, so
 * focus moves into the menu, Escape and arrow keys work, and focus comes back to where it was.
 * Edit and Reply hand it to the composer instead (menu-focus-handoff); Select text hands it to
 * the selection.
 *
 * On a touchscreen the button is not drawn until the message is tapped (use-touch-reveal), so a
 * long press is the menu's gesture there and the button only its discoverable fallback.
 *
 * The row is the trigger: focusable, so the keyboard can ask for its menu. On a coarse pointer
 * its text is not selectable and the browser's callout is off, or a long press would select a
 * word instead of opening the menu; "Select text" selects it on request.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import { MoreVertical } from 'lucide-react';
import { toast } from 'sonner';
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import type { ReactionBinding } from '../reactions/reaction-binding';
import { useMenuFocusHandoff, type MenuFocusHandoff } from '../menu-focus-handoff';
import { BubbleMenuContent, type BubbleActions } from './BubbleMenuContent';
import { fittingPoint, isMenuKey, isOurs, isPointless, openMenuAt, pointBelow, type MenuPoint } from './open-menu';
import { guardRelease } from './release-guard';
import { useLongPress, type LongPressHandlers } from './use-long-press';
import { useTouchReveal, type TouchReveal } from './use-touch-reveal';
import { BUBBLE_TEXT_ATTRIBUTE, selectContents } from './select-text';

interface BubbleMenuProps {
  message: PaneMessage;
  isOwn: boolean;
  /** Who wrote it, for the row's accessible name. */
  senderName: string;
  /** What Copy puts on the clipboard; null where the bubble is not text. */
  copyText: string | null;
  onEdit?: () => void;
  onDelete?: () => void;
  onReply?: () => void;
  focusComposer?: () => void;
  reactions?: ReactionBinding;
  /** The row's layout classes (BubbleFrame's). */
  className: string;
  children: ReactNode;
}

export function BubbleMenu({ message, isOwn, senderName, copyText, onEdit, onDelete, onReply, focusComposer, reactions, className, children }: BubbleMenuProps): JSX.Element {
  const row: MutableRefObject<HTMLDivElement | null> = useRef<HTMLDivElement | null>(null);
  const handoff: MenuFocusHandoff = useMenuFocusHandoff(focusComposer);
  const { copy } = useCopyToClipboard();
  const [selecting, setSelecting] = useState<boolean>(false);
  const pendingSelect: MutableRefObject<boolean> = useRef<boolean>(false);
  const openBelow = (from: Element): void => { if (row.current) openMenuAt(row.current, pointBelow(from, isOwn)); };
  const longPress: LongPressHandlers = useLongPress((target: HTMLElement): void => openBelow(target), Date.now);
  const reveal: TouchReveal = useTouchReveal();
  const pressedBy: MutableRefObject<number | null> = useRef<number | null>(null);

  // Selected on request, then selectable until the selection is let go.
  useEffect(() => {
    if (!selecting) return undefined;
    const text: Element | null = row.current?.querySelector(`[${BUBBLE_TEXT_ATTRIBUTE}]`) ?? null;
    if (text !== null) selectContents(text);
    const onChange = (): void => { if (document.getSelection()?.isCollapsed !== false) setSelecting(false); };
    document.addEventListener('selectionchange', onChange);
    return (): void => document.removeEventListener('selectionchange', onChange);
  }, [selecting]);

  const actions: BubbleActions = {
    onReply: onReply && handoff.toComposer(onReply),
    onEdit: onEdit && handoff.toComposer(onEdit),
    onDelete,
    onCopy: copyText === null ? null : (): void => {
      void copy(copyText).then((done: boolean): void => { if (done) toast.success('Message copied'); });
    },
    onSelectText: copyText === null ? null : (): void => { pendingSelect.current = true; },
  };
  const onCloseAutoFocus = (event: Event): void => {
    if (pendingSelect.current) {
      pendingSelect.current = false;
      event.preventDefault();
      setSelecting(true);
      return;
    }
    handoff.onCloseAutoFocus(event);
  };
  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    longPress.onContextMenu(event);
    if (event.defaultPrevented || isOurs(event.nativeEvent)) return;
    const pressed: MenuPoint = { x: event.clientX, y: event.clientY };
    const pointless: boolean = isPointless(event);
    if (!pointless && fittingPoint(pressed, window.innerWidth) === pressed) return;
    event.preventDefault();
    if (pointless) openBelow(event.currentTarget);
    else {
      // Moved left to fit, the menu opens under the pointer: the button still held must not pick what it lands on.
      if (event.buttons !== 0 && pressedBy.current !== null) guardRelease(document, pressedBy.current);
      openMenuAt(event.currentTarget, pressed);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget || !isMenuKey(event)) return;
    event.preventDefault();
    openBelow(event.currentTarget);
  };

  return (
    <ContextMenu onOpenChange={reveal.onOpenChange}>
      <ContextMenuTrigger
        asChild
        onPointerDown={(event: PointerEvent<HTMLElement>): void => { pressedBy.current = event.pointerId; longPress.onPointerDown(event); }} onPointerMove={longPress.onPointerMove}
        onPointerUp={longPress.onPointerUp} onPointerCancel={longPress.onPointerCancel}
        onClick={reveal.onClick} onContextMenu={onContextMenu} onKeyDown={onKeyDown}
      >
        <div
          ref={row}
          role="article"
          tabIndex={0}
          aria-label={`Message from ${isOwn ? 'you' : senderName}`}
          aria-keyshortcuts="Shift+F10"
          data-testid="message-row"
          className={cn(
            className,
            'rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [-webkit-touch-callout:none]',
            selecting ? 'select-text' : '[@media(pointer:coarse)]:select-none',
          )}
        >
          {children}
          <div className={cn('reveal-on-hover flex-shrink-0 self-center', reveal.hiddenClass)}>
            <Button
              variant="ghost" size="icon" aria-label="Message actions" aria-haspopup="menu"
              className="h-[44px] w-[44px] [@media(pointer:fine)]:h-8 [@media(pointer:fine)]:w-8"
              onClick={(event: MouseEvent<HTMLButtonElement>): void => openBelow(event.currentTarget)}
            >
              <MoreVertical className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </ContextMenuTrigger>
      <BubbleMenuContent message={message} isOwn={isOwn} actions={actions} reactions={reactions} onCloseAutoFocus={onCloseAutoFocus} />
    </ContextMenu>
  );
}

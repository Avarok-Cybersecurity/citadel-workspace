/**
 * A chat's body while documents are open in it: the document on the left and the conversation
 * docked on the right, the conversation alone at full width, the document alone (tabs, where
 * the chat is too narrow for both), or the document with the conversation folded to a rail.
 *
 * The conversation is the same element in every view, so its scroll, draft and focus survive a
 * move. It slides: right into the dock as a document opens, back to full width as the last one
 * closes, folding and unfolding at the right edge (`dock-motion` in index.css: an ease-out
 * transform; under Lite motion a fade instead of the slide; with reduced motion or Animations
 * off, no motion at all). The fold control stays on screen in both states.
 */
import { useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { MessageSquare, PanelRightClose } from 'lucide-react';
import { dockMotion, type DockMotion, type DockView } from '@/lib/chat/doc-dock/dock-view';
import { cn } from '@/lib/utils';
import type { DocDock } from './use-doc-dock';
import { DockSeparator } from './DockSeparator';

/** The folded conversation's rail: its one 44px control and a margin either side. */
export const DOCK_RAIL_PX: number = 56;

const TOGGLE: string = 'inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface DocDockLayoutProps {
  readonly dock: DocDock;
  /** The shown document, or null for none. */
  readonly document: ReactNode;
  /** Whether the Messages tab has news the folded rail should mark. */
  readonly unread: boolean;
  /** Gives the conversation the keyboard (its composer). */
  readonly focusConversation: () => void;
  /** The conversation: its transcript and composer. */
  readonly children: ReactNode;
}

interface Moving {
  readonly motion: DockMotion;
  /** Where the moving part starts, as an x offset from where it lands. */
  readonly fromPx: number;
}

/** Where the moving part starts: the dock from the left edge, the full conversation from the dock's edge, the rail and dock from each other. */
function startOffset(motion: DockMotion, chatWidth: number, width: number): number {
  switch (motion) {
    case 'dock': return -(chatWidth - width);
    case 'undock': return chatWidth - width;
    case 'fold': return -(width - DOCK_RAIL_PX);
    case 'unfold': return width - DOCK_RAIL_PX;
  }
}

/** The move under way since the view last changed; null once it has landed. */
function useMoving(dock: DocDock): [Moving | null, () => void] {
  const [seen, setSeen] = useState<{ view: DockView; moving: Moving | null }>({ view: dock.view, moving: null });
  if (seen.view !== dock.view) {
    const motion: DockMotion | null = dockMotion(seen.view, dock.view);
    const moving: Moving | null = motion === null || dock.chatWidth === null ? null : { motion, fromPx: startOffset(motion, dock.chatWidth, dock.width) };
    setSeen({ view: dock.view, moving });
  }
  return [seen.moving, (): void => setSeen((s: { view: DockView; moving: Moving | null }) => ({ ...s, moving: null }))];
}

export function DocDockLayout({ dock, document, unread, focusConversation, children }: DocDockLayoutProps): JSX.Element {
  const container: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const unfoldButton: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const [moving, landed] = useMoving(dock);
  const { view, measure, revealed } = dock;
  // A drag's width, shown while it is under way; kept (dock.resize) when it is let go.
  const [dragged, setDragged] = useState<number | null>(null);
  const shownWidth: number = dragged ?? dock.width;

  useLayoutEffect((): (() => void) => {
    const element: HTMLDivElement | null = container.current;
    if (element === null) return (): void => undefined;
    measure(Math.round(element.getBoundingClientRect().width));
    const observer: ResizeObserver = new ResizeObserver((entries: ResizeObserverEntry[]): void => {
      for (const entry of entries) measure(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return (): void => observer.disconnect();
  }, [measure]);

  // Messages chosen, or the conversation unfolded: it takes the keyboard once it is drawn.
  useEffect((): void => { if (revealed > 0) focusConversation(); }, [revealed, focusConversation]);
  // Folded with the keyboard inside it: the keyboard goes to the control that unfolds it, not to the page's body.
  useEffect((): void => {
    if (view === 'folded' && window.document.activeElement === window.document.body) unfoldButton.current?.focus();
  }, [view]);

  const docked: boolean = view === 'docked';
  const conversationShown: boolean = view === 'conversation' || docked;
  const motionStyle: CSSProperties | undefined = moving === null ? undefined : ({ '--dock-from': `${moving.fromPx}px` } as CSSProperties);
  const onLanded = (event: AnimationEvent<HTMLElement>): void => { if (event.target === event.currentTarget) landed(); };
  const slides = (motion: DockMotion[]): boolean => moving !== null && motion.includes(moving.motion);

  return (
    <div ref={container} className="relative flex min-h-0 flex-1 overflow-hidden" data-testid="doc-dock" data-dock-view={view}>
      {document !== null && view !== 'conversation' && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="doc-dock-document">{document}</div>
      )}
      {conversationShown && (
        <section
          aria-label="Messages"
          data-testid="doc-dock-conversation"
          onAnimationEnd={onLanded}
          style={docked ? { width: shownWidth, ...motionStyle } : motionStyle}
          className={cn('flex min-h-0 flex-col bg-background', docked ? 'relative z-10 shrink-0 border-l border-border' : 'min-w-0 flex-1', slides(['dock', 'undock', 'unfold']) && 'dock-motion')}
        >
          {docked && (
            <div className="doc-chrome-row flex shrink-0 items-center gap-2 border-b border-border pl-3 pr-1">
              <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">Messages</h2>
              <button type="button" className={TOGGLE} aria-label="Hide messages" title="Hide messages" data-testid="doc-dock-fold" onClick={dock.fold}>
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
          {children}
          {docked && (
            <DockSeparator width={shownWidth} range={dock.range} onDrag={setDragged}
              onResize={(width: number): void => { setDragged(null); dock.resize(width); }} />
          )}
        </section>
      )}
      {view === 'folded' && (
        <div
          style={{ width: DOCK_RAIL_PX, ...motionStyle }} onAnimationEnd={onLanded} data-testid="doc-dock-rail"
          className={cn('relative z-10 flex shrink-0 flex-col items-center border-l border-border bg-background py-1', slides(['fold']) && 'dock-motion')}
        >
          <button ref={unfoldButton} type="button" className={cn(TOGGLE, 'relative')} aria-label={unread ? 'Show messages, unread messages' : 'Show messages'} title="Show messages" data-testid="doc-dock-unfold" onClick={dock.unfold}>
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            {unread && <span className="notification-dot absolute right-[8px] top-[8px]" aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  );
}

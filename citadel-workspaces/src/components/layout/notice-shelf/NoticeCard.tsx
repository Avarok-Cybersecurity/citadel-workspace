/**
 * One card on the shelf above the page (NoticeShelf.tsx): an icon, a heading, what it says, and
 * its buttons, which sit beside the text where there is room and under it where there is not.
 */
import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';

/** In px: the root font is 14px, so rem sizes come out smaller than they read. */
export const NOTICE_BUTTON: string = 'min-h-[44px] min-w-[44px] motion-reduce:transition-none motion-reduce:active:scale-100';

interface NoticeCardProps {
  testId: string;
  data: Readonly<Record<`data-${string}`, string>>;
  heading: ReactNode;
  /** One line of plain text rather than a headline: a reminder. */
  quiet: boolean;
  icon: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}

/**
 * A card that goes away while the keyboard is on it would leave focus on nothing: it moves to the
 * next card's first button, or to the page. A card without focus moves nothing.
 */
function useFocusMovesOn(card: RefObject<HTMLElement>): void {
  useLayoutEffect((): (() => void) => {
    const element: HTMLElement | null = card.current;
    return (): void => {
      if (element === null || !element.contains(document.activeElement)) return;
      queueMicrotask((): void => {
        if (element.isConnected) return;
        const next: HTMLElement | null = document.querySelector<HTMLElement>('[data-notice-card] button') ?? document.getElementById('main-content');
        next?.focus({ preventScroll: true });
      });
    };
  }, [card]);
}

export function NoticeCard({ testId, data, heading, quiet, icon, actions, children }: NoticeCardProps): JSX.Element {
  const card: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  const titleId: string = useId();
  useFocusMovesOn(card);
  return (
    <section
      ref={card}
      aria-labelledby={titleId}
      data-notice-card=""
      data-testid={testId}
      {...data}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 md:flex-row md:flex-wrap md:items-center"
    >
      <div className="flex min-w-0 flex-1 gap-3 md:basis-[260px]">
        <span className="mt-0.5 shrink-0 text-primary-accent">{icon}</span>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id={titleId} className={cn('break-words', quiet ? 'text-sm text-foreground' : 'text-base font-semibold text-foreground')}>{heading}</h2>
          {children}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
    </section>
  );
}

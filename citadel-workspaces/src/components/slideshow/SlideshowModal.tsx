/**
 * A modal that shows a sequence of slides, for any context: every word, picture and control comes
 * from its caller (slide.ts). Top: the window's name, and under it, in another face, the slide's.
 * Then the slide: its picture and its text, which scroll if they must, and at their foot the settings
 * row it needs, which never scrolls out of sight. Then the chevrons, each
 * drawn only where there is a slide to go to. At the foot, Skip at the far left and Next at the far
 * right, which is Finish on the last slide. Where it can go is lib/slideshow/navigation.ts.
 *
 * Radix's dialog traps focus and closes on Esc. Focus starts on the dialog itself, not its first
 * control, so a slide's settings are never changed by a stray key. The arrow keys turn the page; a
 * change is announced politely. Sizes are in px: the root font is 14px, so rem runs small, and
 * every target is 44px on a phone.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { afterPrimary, arrowIntent, canGo, firstSlide, go, primaryAction, type Direction, type SlidePosition } from '@/lib/slideshow/navigation';
import type { Slide, SlideshowExit, SlideshowLabels } from './slide';
import { SlideMedia } from './SlideMedia';

export interface SlideshowModalProps {
  open: boolean;
  /** The window's name, at the top. */
  title: string;
  /** Fixed while it is open. */
  slides: readonly Slide[];
  labels: SlideshowLabels;
  onClose: (exit: SlideshowExit) => void;
  testId: string;
}

const CHEVRON: string = 'inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const typedInto = (target: EventTarget): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function SlideshowModal({ open, title, slides, labels, onClose, testId }: SlideshowModalProps): JSX.Element {
  const [at, setAt] = useState<SlidePosition>((): SlidePosition => firstSlide(slides.length));
  const [moved, setMoved] = useState<Direction | null>(null);
  const content: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const forward: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const primary: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const bodyId: string = useId();
  if (at.count !== slides.length) throw new Error(`A slideshow's slides are fixed while it is open (${at.count} became ${slides.length})`);
  const slide: Slide = slides[at.index];

  const turn = (direction: Direction): void => {
    if (!canGo(at, direction)) return;
    setAt(go(at, direction));
    setMoved(direction);
  };

  // A chevron that is no longer drawn takes focus with it: on the last slide it passes to Finish,
  // on the first to the forward chevron.
  useEffect((): void => {
    if (moved === null) return;
    const active: Element | null = document.activeElement;
    if (active !== null && active !== document.body && content.current?.contains(active)) return;
    (moved === 'forward' ? primary.current : forward.current)?.focus();
  }, [at, moved]);

  const onPrimary = (): void => {
    const next: ReturnType<typeof afterPrimary> = afterPrimary(at);
    if ('finished' in next) onClose('finish');
    else { setAt(next.to); setMoved('forward'); }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const direction: Direction | null = arrowIntent(event.key);
    if (direction === null || typedInto(event.target)) return;
    event.preventDefault();
    turn(direction);
  };

  const enter: string = moved === 'back' ? 'slide-in-from-left-4' : 'slide-in-from-right-4';
  return (
    <Dialog open={open} onOpenChange={(next: boolean): void => { if (!next) onClose('dismiss'); }}>
      <DialogContent ref={content} data-testid={testId} aria-describedby={bodyId} onKeyDown={onKeyDown}
        onOpenAutoFocus={(event: Event): void => { event.preventDefault(); content.current?.focus(); }}
        className="flex max-h-[calc(var(--app-height,100dvh)-24px)] w-[calc(100%-24px)] flex-col gap-0 overflow-hidden p-0 focus:outline-none sm:max-h-[calc(var(--app-height,100dvh)-64px)] sm:max-w-[560px]">
        <header className="border-b border-border px-[20px] pb-[14px] pr-[60px] pt-[18px] sm:px-[28px] sm:pr-[64px] sm:pt-[22px]" data-testid="slideshow-header">
          <DialogTitle className="font-mono text-[12px] font-medium uppercase leading-[16px] tracking-[0.16em] text-muted-foreground" data-testid="slideshow-title">
            {title}
          </DialogTitle>
          <h3 className="mt-[6px] font-sans text-[20px] font-semibold leading-[26px] tracking-[-0.01em] text-foreground sm:text-[22px] sm:leading-[28px]" data-testid="slideshow-slide-name">
            {slide.name}
          </h3>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-[20px] py-[18px] sm:px-[28px]" data-testid="slideshow-main">
          <div key={slide.id} className={`space-y-[16px] duration-200 animate-in fade-in-0 ${moved === null ? '' : enter}`} data-testid="slideshow-slide" data-slide={slide.id}>
            {slide.image !== null && <SlideMedia image={slide.image} labels={labels} />}
            <DialogDescription asChild>
              <div id={bodyId} className="space-y-[10px] text-[14px] leading-[22px] text-foreground/90" data-testid="slideshow-body">{slide.body}</div>
            </DialogDescription>
          </div>
        </div>
        {slide.settings !== null && (
          <div key={slide.id} className="px-[20px] pb-[14px] duration-200 animate-in fade-in-0 sm:px-[28px]" data-testid="slideshow-settings-band">
            <div className="rounded-[12px] border border-border bg-muted/40 px-[12px] py-[6px]" data-testid="slideshow-settings">{slide.settings}</div>
          </div>
        )}
        {at.count > 1 && (
          <nav aria-label={title} className="flex items-center justify-between gap-[12px] border-t border-border px-[20px] py-[8px] sm:px-[28px]" data-testid="slideshow-chevrons">
            {canGo(at, 'back')
              ? <button type="button" className={CHEVRON} aria-label={labels.previousSlide} onClick={(): void => turn('back')} data-testid="slideshow-previous"><ChevronLeft className="h-[20px] w-[20px]" aria-hidden="true" /></button>
              : <span className="h-[44px] w-[44px] shrink-0" aria-hidden="true" />}
            <ol className="flex items-center gap-[6px]" aria-hidden="true">
              {slides.map((s: Slide, i: number): JSX.Element => (
                <li key={s.id} className={`h-[6px] rounded-full transition-all duration-200 ${i === at.index ? 'w-[18px] bg-primary' : 'w-[6px] bg-muted-foreground/40'}`} />
              ))}
            </ol>
            {canGo(at, 'forward')
              ? <button ref={forward} type="button" className={CHEVRON} aria-label={labels.nextSlide} onClick={(): void => turn('forward')} data-testid="slideshow-next-chevron"><ChevronRight className="h-[20px] w-[20px]" aria-hidden="true" /></button>
              : <span className="h-[44px] w-[44px] shrink-0" aria-hidden="true" />}
          </nav>
        )}
        <footer className="flex items-center justify-between gap-[12px] border-t border-border px-[20px] py-[14px] sm:px-[28px]" data-testid="slideshow-footer">
          <Button type="button" variant="ghost" className="h-[44px] px-[14px] text-[14px]" onClick={(): void => onClose('skip')} data-testid="slideshow-skip">{labels.skip}</Button>
          <Button ref={primary} type="button" className="h-[44px] min-w-[112px] px-[20px] text-[14px]" onClick={onPrimary} data-testid="slideshow-primary" data-action={primaryAction(at)}>
            {primaryAction(at) === 'finish' ? labels.finish : labels.next}
          </Button>
        </footer>
        <p className="sr-only" aria-live="polite" data-testid="slideshow-announcement">{moved === null ? '' : labels.position(at.index + 1, at.count, slide.name)}</p>
      </DialogContent>
    </Dialog>
  );
}

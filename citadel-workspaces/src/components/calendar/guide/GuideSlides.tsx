/**
 * The guide as a slide show: the task's pages one at a time (guide-flow.ts), each sliding in where
 * motion is welcome: from the right going on, from the left going Back. The slide is clipped to the
 * card's width, so a page entering from the side never widens what scrolls around it (that showed
 * a sideways scrollbar nothing could scroll). The rest: with Back always there, a step count and a bar that fills as
 * the task nears its end, and Close to leave it. Focus moves to each new question so a screen
 * reader hears it.
 */
import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import { ArrowLeft, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { current, progress, type GuideAnswer, type GuideState, type GuideWorld, type PageId } from '@/lib/calendar/guide/guide-flow';
import { TILES } from './GuideRow';
import { GuidePage } from './GuidePage';
import type { GuideActions, GuideData } from './guide-types';

export interface GuideSlidesProps {
  readonly state: GuideState;
  readonly world: GuideWorld;
  readonly data: GuideData;
  readonly actions: GuideActions;
  readonly onAnswer: (value: GuideAnswer) => void;
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onDone: (said: string) => void;
}

export function GuideSlides({ state, world, data, actions, onAnswer, onBack, onClose, onDone }: GuideSlidesProps): JSX.Element {
  const { step, of } = progress(state, world);
  const page: PageId = current(state);
  const box: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const depth: MutableRefObject<number> = useRef<number>(state.trail.length);
  const back: boolean = state.trail.length < depth.current;
  useEffect((): void => { depth.current = state.trail.length; }, [state.trail.length]);
  useEffect((): void => { box.current?.querySelector<HTMLElement>('[data-testid="calendar-guide-question"]')?.focus(); }, [page]);
  const title: string = TILES.find((t) => t.task === state.task)?.label ?? '';
  return (
    <section aria-labelledby="calendar-guide-task" data-testid="calendar-guide-slides" data-page={page}
      className="flex min-w-0 flex-col gap-[14px] rounded-2xl border border-primary/50 bg-gradient-to-br from-primary/5 via-card to-card p-[14px] dark:border-primary/60 dark:from-primary/10">
      <div className="flex min-w-0 items-center justify-between gap-[8px]">
        <Button variant="outline" className="h-[44px] min-w-[44px] gap-[6px] rounded-xl px-[12px]" onClick={onBack} data-testid="calendar-guide-back">
          <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
          <span>Back</span>
        </Button>
        <h2 id="calendar-guide-task" className="min-w-0 truncate text-base font-semibold text-foreground">{title}</h2>
        <Button variant="ghost" className="h-[44px] w-[44px] rounded-xl p-0" aria-label="Close" onClick={onClose} data-testid="calendar-guide-close">
          <X className="h-[20px] w-[20px]" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-col gap-[6px]">
        <p className="text-sm font-medium text-muted-foreground" data-testid="calendar-guide-step">Step {step} of {of}</p>
        <div className="h-[8px] overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="How far along" aria-valuemin={1} aria-valuemax={of} aria-valuenow={step}>
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(step / of) * 100}%` }} />
        </div>
      </div>
      {/* Clipped across, with room left for the choices' focus rings, never down: a page is as tall as it is. */}
      <div className="-mx-[6px] overflow-x-clip px-[6px]" data-testid="calendar-guide-stage">
        <div ref={box} key={page} className={cn('motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300 motion-safe:ease-out', back ? 'motion-safe:slide-in-from-left-4' : 'motion-safe:slide-in-from-right-4')}>
          <GuidePage page={page} answers={state.answers} data={data} actions={actions} onAnswer={onAnswer} onDone={onDone} />
        </div>
      </div>
    </section>
  );
}

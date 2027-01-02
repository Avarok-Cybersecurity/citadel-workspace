/**
 * One group of the "Desktop style" dialog: a few things of which exactly one is in use, each a
 * card with a picture of itself. A radio group in the full sense: the one in use is the tab
 * stop, arrows walk the group and choose as they go (round its ends), Home and End go to them.
 */
import { useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

export interface StyleChoice { readonly id: string; readonly name: string; readonly about: string; readonly picture: ReactNode }
interface StyleGroupProps {
  /** The group's name, as it is headed and announced. */
  name: string;
  about: string;
  choices: readonly StyleChoice[];
  inUse: string;
  /** The test id of a card is this and the choice's id. */
  testid: string;
  onChoose: (id: string) => void;
}

const STEP: Readonly<Record<string, -1 | 1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function StyleGroup({ name, about, choices, inUse, testid, onChoose }: StyleGroupProps): JSX.Element {
  const group: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const go = (to: number): void => {
    const at: StyleChoice = choices[(to + choices.length) % choices.length];
    onChoose(at.id);
    group.current?.querySelector<HTMLElement>(`[data-choice="${CSS.escape(at.id)}"]`)?.focus();
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const from: number = choices.findIndex((c: StyleChoice): boolean => c.id === (event.target as HTMLElement).dataset.choice);
    const to: number | null = from < 0 ? null : event.key in STEP ? from + STEP[event.key] : event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    go(to);
  };
  const id: string = `${testid}-group`;
  return (
    <section className="flex flex-col gap-[8px]">
      <header className="flex flex-col px-[2px]"><h3 id={id} className="text-sm font-semibold text-foreground">{name}</h3><p className="text-[12.5px] text-muted-foreground">{about}</p></header>
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- a radio group's tab stop is its checked radio, never the group */}
      <div ref={group} role="radiogroup" aria-labelledby={id} className="grid grid-cols-2 gap-[10px] p-[2px] sm:grid-cols-3" onKeyDown={onKey}>
        {choices.map((choice: StyleChoice): JSX.Element => {
          const on: boolean = choice.id === inUse;
          return (
            <button key={choice.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-choice={choice.id} data-name={choice.name} data-testid={`${testid}-${choice.id}`} onClick={(): void => onChoose(choice.id)}
              className="flex min-h-[44px] min-w-0 flex-col gap-[8px] rounded-[10px] border border-border bg-card p-[8px] text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-primary aria-checked:ring-2 aria-checked:ring-primary">
              {choice.picture}
              <span className="flex min-w-0 flex-col px-[2px]"><span className="text-sm font-semibold text-foreground">{choice.name}{on ? ' · in use' : ''}</span><span className="text-[12.5px] text-muted-foreground">{choice.about}</span></span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

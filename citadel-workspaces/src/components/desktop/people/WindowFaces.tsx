/**
 * Who else is in this window, in its bar just before the controls: up to three faces, people round
 * and bots square, and the number of the rest (lib/desktop/people/bar-room.ts says how many); nothing
 * at all when nobody is. Pointing at it or reaching it by key names them; pressing it folds the
 * list down from the bar (PeoplePanel.tsx). A screen reader hears of the window in front only, once
 * coming and going has settled.
 */
import { useEffect, useRef, useState, type MutableRefObject, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { barRoom, type BarRoom } from '@/lib/desktop/people/bar-room';
import type { PeopleStore, WindowPerson } from '@/lib/desktop/people/window-people';
import { aloud, hintLines, peopleWords, sayAfter } from '@/lib/desktop/people/words';
import { useDeskPorts, type ClockPort } from '../desk-ports';
import { PeoplePanel } from './PeoplePanel';
import { usePeopleIn } from './window-people-context';
import './people.css';

function useAloud(text: string, clock: ClockPort): string {
  const [said, setSaid] = useState<string>('');
  const last: MutableRefObject<{ readonly text: string; readonly at: number } | null> = useRef(null);
  useEffect((): (() => void) | undefined => {
    const wait: number | null = sayAfter(text, last.current, clock.now());
    return wait === null ? undefined : clock.after(wait, (): void => { last.current = { text, at: clock.now() }; setSaid(text); });
  }, [text, clock]);
  return said;
}

interface WindowFacesProps {
  store: PeopleStore;
  /** Of the whole bar. */
  widthPx: number;
  /** What is in the window has tools of its own in the bar. */
  tools: boolean;
  /** The window in front: the one that says aloud who is in it, and whose list can be open. */
  active: boolean;
  /** The frame, over which the list is drawn. */
  over: RefObject<HTMLElement>;
}

/** The bar under it moves the window; what is pressed here is this one's. */
const own = (event: { stopPropagation: () => void }): void => event.stopPropagation();

export function WindowFaces({ store, widthPx, tools, active, over }: WindowFacesProps): JSX.Element {
  const people: readonly WindowPerson[] = usePeopleIn(store);
  const { clock } = useDeskPorts();
  const [open, setOpen] = useState<boolean>(false);
  const button: MutableRefObject<HTMLButtonElement | null> = useRef<HTMLButtonElement>(null);
  const said: string = useAloud(active ? aloud(people) : '', clock);
  const { faces, rest }: BarRoom = barRoom({ widthPx, tools, people: people.length });
  // Nobody is left to list, or another window came in front of this one.
  if (open && (people.length === 0 || !active)) setOpen(false);
  return (
    <>
      <span role="status" className="sr-only" data-testid="desk-people-said">{said}</span>
      {people.length > 0 && (
        <TooltipProvider delayDuration={300}>
          <Tooltip open={open ? false : undefined}>
            <TooltipTrigger asChild>
              <button ref={button} type="button" className="desk-people" aria-label={peopleWords(people)} aria-haspopup="dialog" aria-expanded={open} data-testid="desk-people" onPointerDown={(e: PointerEvent): void => own(e)} onDoubleClick={own} onClick={(): void => setOpen(!open)}>
                {people.slice(0, faces).map((p: WindowPerson): JSX.Element => <MemberAvatar key={p.cid.toString()} username={p.username ?? p.name} name={p.name} bot={p.kind === 'bot'} className="desk-face" />)}
                {rest > 0 && <span className="desk-people-n" data-testid="desk-people-n">{faces > 0 ? `+${rest}` : rest}</span>}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="desk-people-hint" data-testid="desk-people-hint">{hintLines(people).map((line: string, i: number): JSX.Element => <span key={i}>{line}</span>)}</TooltipContent>
          </Tooltip>
          {open && over.current !== null && createPortal(<PeoplePanel people={people} opener={button} onClose={(): void => setOpen(false)} />, over.current)}
        </TooltipProvider>
      )}
    </>
  );
}

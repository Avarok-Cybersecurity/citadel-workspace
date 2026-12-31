/** Find in the field over it: the word, which of how many, and the ways to the next and the last. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';
import { nextPlace, placesOf } from '@/lib/citadel-apps/text/text-search';
import { markFound, type Found } from './found-mark';

interface FindBarProps {
  field: RefObject<HTMLTextAreaElement>;
  /** What the word is marked in, behind the field. */
  behind: RefObject<HTMLElement>;
  wraps: boolean;
  onClose: () => void;
}
interface Which { readonly at: number; readonly of: number; readonly place: Found | null }

export function FindBar({ field, behind, wraps, onClose }: FindBarProps): JSX.Element {
  const [wanted, setWanted] = useState<string>('');
  const [found, setFound] = useState<Which | null>(null);
  const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const input: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  useEffect((): void => input.current?.focus(), []);
  const place: Found | null = found?.place ?? null;
  useLayoutEffect((): (() => void) | undefined => {
    const [area, under]: readonly [HTMLTextAreaElement | null, HTMLElement | null] = [field.current, behind.current];
    if (area === null || under === null || place === null) return undefined;
    let unmark: () => void = markFound(under, area, place, wraps);
    const sized: ResizeObserver = new ResizeObserver((): void => { unmark(); unmark = markFound(under, area, place, wraps); });
    sized.observe(area);
    // What was found is where it was only until the text changes.
    const changed = (): void => setFound(null);
    area.addEventListener('input', changed);
    return (): void => { sized.disconnect(); area.removeEventListener('input', changed); unmark(); };
  }, [field, behind, place, wraps]);

  const go = (word: string, back: boolean, from: number): void => {
    const area: HTMLTextAreaElement | null = field.current;
    if (area === null) return;
    const places: number[] = placesOf(area.value, word);
    if (word === '' || places.length === 0) { setFound(word === '' ? null : { at: 0, of: 0, place: null }); return; }
    const which: number = nextPlace(places, from, back);
    // The field's own selection too: closing goes on from there.
    area.setSelectionRange(places[which], places[which] + word.length);
    setFound({ at: which + 1, of: places.length, place: { from: places[which], length: word.length } });
  };
  const next = (back: boolean): void => { const area: HTMLTextAreaElement | null = field.current; if (area !== null) go(wanted, back, back ? area.selectionStart : area.selectionEnd); };
  const onKey = (event: KeyboardEvent): void => {
    if (isEnterCommit(event) && event.target === input.current) { event.preventDefault(); next(event.shiftKey); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
  };
  const none: boolean = found === null || found.of === 0;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape and Enter of the controls in it
    <div role="search" className="app-text-find" data-testid="app-text-find" onKeyDown={onKey}>
      <input {...optOut} ref={input} type="text" aria-label="Find in this text" placeholder="Find" autoComplete="off" spellCheck={false} value={wanted}
        onChange={(event): void => { setWanted(event.target.value); go(event.target.value, false, field.current?.selectionStart ?? 0); }} />
      <output aria-live="polite">{found === null ? '' : found.of === 0 ? 'Not found' : `${found.at} of ${found.of}`}</output>
      <button type="button" className="app-text-tool" aria-label="The one before" disabled={none} onClick={(): void => next(true)}><ChevronUp aria-hidden="true" /></button>
      <button type="button" className="app-text-tool" aria-label="The next one" disabled={none} onClick={(): void => next(false)}><ChevronDown aria-hidden="true" /></button>
      <button type="button" className="app-text-tool" aria-label="Close find" onClick={onClose}><X aria-hidden="true" /></button>
    </div>
  );
}

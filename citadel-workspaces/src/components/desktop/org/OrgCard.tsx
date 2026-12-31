/**
 * What is known of one place, beside it: its name and level, this person's desktop there and what
 * is on it, then the page's own part (who is there, the actions). A line that is not known is not
 * drawn. It says nothing of what others have open: nobody's desktop is told to anyone.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { X } from 'lucide-react';
import type { OrgPlace } from '@/lib/desktop/org-layout';
import type { DeskEntry } from '../desk-entries';
import { DeskGlyph } from '../DeskGlyph';
import type { OrgPorts } from './org-ports';

export type DeskThere = { readonly kind: 'here' | 'open' | 'saved'; readonly entries: readonly DeskEntry[] } | null;
interface OrgCardProps {
  place: OrgPlace; there: DeskThere; ports: OrgPorts; phone: boolean;
  /** The window waiting for a place, and why it may not go here. */
  bring: { readonly name: string; readonly refused: boolean } | null;
  at: { readonly x: number; readonly y: number } | null;
  onSize: (h: number) => void;
  onEnter: () => void; onClose: () => void; onLeave: () => void;
  onPointer: (inside: boolean) => void;
}
const STATE: Record<'here' | 'open' | 'saved', string> = { here: 'You are here.', open: 'Your desktop is open here.', saved: 'Closed. What was open is saved.' };
const windows = (n: number): string => (n === 1 ? '1 window' : `${n} windows`);

export function OrgCard({ place, there, ports, phone, bring, at, onSize, onEnter, onClose, onLeave, onPointer }: OrgCardProps): JSX.Element {
  const el: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState<number>(0);
  useLayoutEffect((): (() => void) | undefined => {
    if (el.current === null) return undefined;
    const card: HTMLDivElement = el.current;
    const measure = (): void => { setTall(card.offsetHeight); onSize(card.offsetHeight); };
    measure();
    const watch: ResizeObserver = new ResizeObserver(measure);
    watch.observe(card);
    return (): void => watch.disconnect();
  }, [onSize]);
  const act: string = bring !== null ? `Put ${bring.name} here` : there === null ? 'Start a desktop here' : there.kind === 'saved' ? 'Open what was saved' : there.kind === 'here' ? 'Back to this desktop' : 'Go to your desktop';
  return (
    <div ref={el} role="group" aria-label={`About ${place.name}`} className="org-card" data-phone={phone} data-ready={tall > 0} data-testid="org-card" style={at === null ? undefined : { transform: `translate3d(${at.x}px, ${at.y}px, 0)` }} onPointerEnter={(): void => onPointer(true)} onPointerLeave={(): void => onPointer(false)}>
      <header><div><h3>{place.name}</h3><p>{place.kind}{place.inside === 0 ? '' : ` · ${place.inside} inside you can enter`}</p></div>
        <button type="button" className="org-tool" aria-label="Close" onClick={onClose}><X aria-hidden className="h-[16px] w-[16px]" /></button></header>
      {there !== null && <div className="org-card-there"><p>{STATE[there.kind]} {there.entries.length > 0 && <span>{windows(there.entries.length)}</span>}</p>
        {there.entries.length > 0 && <ul>{there.entries.slice(0, 4).map((e: DeskEntry, i: number): JSX.Element => <li key={i}><DeskGlyph entry={e} size={20} /><span>{e.name}</span></li>)}</ul>}</div>}
      {bring?.refused === true && <p className="org-no" role="status">{bring.name} may not run here: it is not installed for this place.</p>}
      <button type="button" className="org-go" disabled={bring?.refused === true} onClick={onEnter} data-testid="org-enter">{act}</button>
      {ports.About({ nodeId: place.id, name: place.name, phone, onLeave })}
    </div>
  );
}

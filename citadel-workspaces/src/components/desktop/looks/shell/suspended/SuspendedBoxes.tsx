/**
 * The apps the person has suspended, as grey boxes against the clock: what each holds is said on
 * its card, and a press takes it up again. More than fit are behind one box that lists them.
 * They are the person's own: nobody else on a shared desktop is told that they are there.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Trash2 } from 'lucide-react';
import { mostBoxes, sharedOut } from '@/lib/desktop/suspended/suspended';
import { DeskGlyph } from '../../../DeskGlyph';
import type { SuspendedBox, SuspendedShell } from '../../../use-app-windows';
import { AskFirst, SuspendedCard } from './SuspendedCard';
import { useCard, type CardHand } from './use-card';
import './suspended.css';

interface BoxesProps { suspended: SuspendedShell; deskW: number; phone: boolean }

/** The ones that came while this was on screen slide in; what was there from the start stands. */
function useCame(boxes: readonly SuspendedBox[]): ReadonlySet<string> {
  const known: MutableRefObject<Set<string> | null> = useRef<Set<string> | null>(null);
  const came: MutableRefObject<Set<string>> = useRef<Set<string>>(new Set());
  if (known.current === null) known.current = new Set(boxes.map((b: SuspendedBox): string => b.entry.id));
  for (const { entry } of boxes) if (!known.current.has(entry.id)) { known.current.add(entry.id); came.current.add(entry.id); }
  return came.current;
}

const wordsOf = ({ entry, card }: SuspendedBox): string => [`${entry.title}, ${entry.appName}, suspended`, entry.tooltip, card.said ?? ''].filter((s: string): boolean => s !== '').join('. ');

function Box({ box, suspended, came, touch }: { box: SuspendedBox; suspended: SuspendedShell; came: boolean; touch: boolean }): JSX.Element {
  const hand: CardHand = useCard(touch);
  const [asking, setAsking] = useState<boolean>(false);
  useEffect((): void => { if (!hand.open) setAsking(false); }, [hand.open]);
  const { entry, card, app } = box;
  const press = (): void => { if (card.can === 'resume' && !hand.byTouch()) suspended.resume(entry); else hand.show(!hand.open); };
  return (
    <div className="desk-zz-at" {...hand.around}>
      <button type="button" className="desk-zz-box" data-hot={card.said !== null} data-came={came} aria-expanded={hand.open} aria-haspopup="dialog" aria-label={wordsOf(box)} data-testid="desk-suspended"
        onPointerDown={hand.onPress} onClick={press} onKeyDown={(e): void => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); hand.show(true); setAsking(true); } }}>
        <DeskGlyph entry={app} size={26} />
      </button>
      {hand.open && <SuspendedCard box={box} suspended={suspended} asking={asking} onAsk={setAsking} onKept={hand.back} />}
    </div>
  );
}

function Rest({ boxes, suspended, touch }: { boxes: readonly SuspendedBox[]; suspended: SuspendedShell; touch: boolean }): JSX.Element {
  const hand: CardHand = useCard(touch);
  const [asking, setAsking] = useState<string | null>(null);
  useEffect((): void => { if (!hand.open) setAsking(null); }, [hand.open]);
  const asked: SuspendedBox | undefined = boxes.find((b: SuspendedBox): boolean => b.entry.id === asking);
  return (
    <div className="desk-zz-at" {...hand.around}>
      <button type="button" className="desk-zz-box" data-hot={boxes.some((b: SuspendedBox): boolean => b.card.said !== null)} aria-expanded={hand.open} aria-haspopup="dialog" aria-label={`${boxes.length} more suspended`} data-testid="desk-suspended-more"
        onPointerDown={hand.onPress} onClick={(): void => hand.show(!hand.open)}>+{boxes.length}</button>
      {hand.open && (
        <div role="dialog" aria-label="More suspended" tabIndex={-1} className="desk-zz-card" data-testid="desk-suspended-card">
          {asked !== undefined ? <AskFirst entry={asked.entry} onKeep={(): void => { setAsking(null); hand.back(); }} onThrow={(): void => { setAsking(null); suspended.drop(asked.entry); hand.back(); }} />
            : <><div className="desk-zz-head"><b>Suspended</b><span className="desk-zz-state">{boxes.length} more</span></div><div className="desk-zz-list">{boxes.map((box: SuspendedBox): JSX.Element => (
              <div key={box.entry.id} className="desk-zz-row">
                <button type="button" className="desk-zz-item" onClick={(): void => { if (box.card.can === 'resume') suspended.resume(box.entry); else if (box.card.can === 'install') suspended.install(box.entry); else suspended.save(box.entry); }} aria-label={`${box.card.can === 'resume' ? 'Resume' : box.card.can === 'install' ? 'Install again' : 'Save a copy'}: ${wordsOf(box)}`}>
                  <DeskGlyph entry={box.app} size={22} /><span className="min-w-0 flex-1 truncate text-left"><b>{box.entry.title}</b>{box.entry.tooltip !== '' && <small> {box.entry.tooltip}</small>}</span>
                  <span className="desk-zz-go">{box.card.can === 'resume' ? 'Resume' : box.card.can === 'install' ? 'Install' : 'Save'}</span>
                </button>
                <button type="button" className="desk-zz-bin" aria-label={`Throw away ${box.entry.title}`} title="Throw away…" onClick={(): void => setAsking(box.entry.id)}><Trash2 aria-hidden className="h-[16px] w-[16px]" /></button>
              </div>
            ))}</div></>}
        </div>
      )}
    </div>
  );
}

export function SuspendedBoxes({ suspended, deskW, phone }: BoxesProps): JSX.Element | null {
  const came: ReadonlySet<string> = useCame(suspended.boxes);
  const { shown, rest } = sharedOut(suspended.boxes, mostBoxes(deskW, phone));
  if (suspended.boxes.length === 0) return null;
  return (
    <div className="desk-zz" data-phone={phone} role="group" aria-label="Suspended apps" data-testid="desk-suspended-apps">
      {shown.map((box: SuspendedBox): JSX.Element => <Box key={box.entry.id} box={box} suspended={suspended} came={came.has(box.entry.id)} touch={phone} />)}
      {rest.length > 0 && <Rest boxes={rest} suspended={suspended} touch={phone} />}
    </div>
  );
}

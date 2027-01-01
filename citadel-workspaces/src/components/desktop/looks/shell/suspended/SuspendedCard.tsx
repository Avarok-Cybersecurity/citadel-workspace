/** What one suspended app holds, in the app's own line and the desktop's, and what can be done with it. Throwing it away is asked once more, here. */
import { useEffect, useRef, type RefObject } from 'react';
import type { SuspendedEntry } from '@/lib/desktop/suspended/suspended';
import { DeskGlyph } from '../../../DeskGlyph';
import type { SuspendedBox, SuspendedShell } from '../../../use-app-windows';

interface CardProps { box: SuspendedBox; suspended: SuspendedShell; asking: boolean; onAsk: (ask: boolean) => void; /** It was asked, and the answer was no. */ onKept: () => void }

export function AskFirst({ entry, onKeep, onThrow }: { entry: SuspendedEntry; onKeep: () => void; onThrow: () => void }): JSX.Element {
  const keep: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  useEffect((): void => keep.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <div className="desk-zz-ask"><b>Throw away “{entry.title}”?</b><span>{entry.tooltip === '' ? '' : `${entry.tooltip}. `}It will be gone for good.</span></div>
      <div className="desk-zz-acts">
        <button ref={keep} type="button" className="desk-do" onClick={onKeep}>Keep it</button>
        <button type="button" className="desk-do" data-kind="bad" onClick={onThrow} data-testid="desk-suspended-gone">Throw away</button>
      </div>
    </>
  );
}

export function SuspendedCard({ box, suspended, asking, onAsk, onKept }: CardProps): JSX.Element {
  const { entry, app, card } = box;
  const bin: JSX.Element = <button type="button" className="desk-do" onClick={(): void => onAsk(true)} data-testid="desk-suspended-throw">Throw away…{card.can === 'resume' && <kbd aria-hidden="true">Del</kbd>}</button>;
  return (
    <div role="dialog" aria-label={`${entry.title}, suspended`} tabIndex={-1} className="desk-zz-card" data-testid="desk-suspended-card">
      {asking ? <AskFirst entry={entry} onKeep={(): void => { onKept(); onAsk(false); }} onThrow={(): void => suspended.drop(entry)} /> : (
        <>
          <div className="desk-zz-head"><DeskGlyph entry={app} size={22} /><b className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{entry.title}</b><span className="desk-zz-state">{entry.appName} · suspended</span></div>
          {entry.tooltip !== '' && <div className="desk-zz-said">{entry.tooltip}</div>}
          {card.said !== null && <div className="desk-zz-warn"><i aria-hidden="true" /><span>{card.said}</span></div>}
          <div className="desk-zz-acts">
            {card.can === 'resume' && <button type="button" className="desk-do" data-kind="main" onClick={(): void => suspended.resume(entry)} data-testid="desk-suspended-resume">Resume<kbd aria-hidden="true">Enter</kbd></button>}
            {card.can === 'install' && <button type="button" className="desk-do" data-kind="main" onClick={(): void => suspended.install(entry)}>Install again</button>}
            {card.can !== 'resume' && <button type="button" className="desk-do" onClick={(): void => suspended.save(entry)} data-testid="desk-suspended-save">Save a copy</button>}
            {bin}
          </div>
        </>
      )}
    </div>
  );
}

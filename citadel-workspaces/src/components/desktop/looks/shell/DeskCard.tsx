/**
 * A file standing on the desktop as a card, in place of its icon: its name to hold it by, the way
 * back to an icon, what its app shows of it, and a corner to size it by. The card is the ground's as
 * an icon is (the same keys, menu and holding, DeskGround.tsx); what is inside it is its app's, and
 * nothing done in there reaches the ground.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from 'react';
import { useMotionTier } from '@/hooks/use-motion-tier';
import type { MotionTier } from '@/lib/motion-tier';
import type { CardSize, DeskCard as Card } from '@/lib/desktop/desk-cards';
import { NONE_CHOSEN } from '@/lib/desktop/icon-choice';
import { ICON_GAP, spotOf, type Spot } from '@/lib/desktop/icon-grid';
import type { Cell } from '@/lib/desktop/window-types';
import { cardEntrances, entranceOf } from '../../card-entrances';
import { DeskName, RecentGlyph } from '../../DeskGlyph';
import { useDeskPorts, type DeskPorts, type PaneFile } from '../../desk-ports';
import type { GroundItem, GroundModel } from '../../ground-model';
import { boxAt, pxOf, spanFor } from './ground-boxes';
import { ICON_MIDDLE_Y, useCardMotion } from './use-card-motion';
import { useCardSize, type CardResize } from './use-card-size';
import type { GroundPointer } from './use-ground-pointer';
import './card.css';

interface DeskCardProps { item: GroundItem; card: Card; ground: GroundModel; pointer: GroundPointer; phone: boolean }

const GLYPH: number = 20;
const ICON: number = 44;
const own = (event: SyntheticEvent): void => event.stopPropagation();

/** Puts the keyboard in the field the card's app shows, once it does and the menu that asked for the card has let go of it; not once the person has gone on to something else. */
function useWriteAtOnce(box: RefObject<HTMLElement>, wanted: boolean): void {
  useEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = box.current;
    if (!wanted || el === null) return undefined;
    const give = (): void => {
      const field: HTMLTextAreaElement | null = el.querySelector('textarea');
      if (field === null || (document.activeElement !== el && document.activeElement !== document.body)) return;
      done();
      field.focus({ preventScroll: true });
    };
    const watch: MutationObserver = new MutationObserver(give);
    const done = (): void => { watch.disconnect(); el.removeEventListener('focusin', give); document.removeEventListener('pointerdown', done, true); document.removeEventListener('keydown', goneOn, true); };
    const goneOn = (event: globalThis.KeyboardEvent): void => { if (event.key === 'Tab' || event.key === 'Escape') done(); };
    watch.observe(el, { childList: true, subtree: true });
    el.addEventListener('focusin', give);
    document.addEventListener('pointerdown', done, true);
    document.addEventListener('keydown', goneOn, true);
    give();
    return done;
  }, [box, wanted]);
}
/** Whether something was done with the card itself, and not in what its app shows. */
const onCard = (event: SyntheticEvent): boolean => !(event.target instanceof Element && event.target.closest('.desk-card-body') !== null);

export function DeskCard({ item, card, ground, pointer, phone }: DeskCardProps): JSX.Element {
  const { key, name } = item;
  const { grid, layout, home, tellCards } = ground;
  const ports: DeskPorts = useDeskPorts();
  const tier: MotionTier = useMotionTier();
  const box: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const face: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [entrance] = useState<{ readonly from: DOMRect | null } | null>((): { from: DOMRect | null } | null => { const from: DOMRect | null | undefined = cardEntrances.get(entranceOf(ground.id, key)); return from === undefined ? null : { from }; });
  const [arrived, setArrived] = useState<boolean>(entrance === null);
  const leaving: boolean = ground.leaving.has(key);
  const cell: Cell = layout.get(key) as Cell;
  const shown: CardSize = spanFor(key, ground);

  const [at, was]: readonly [Spot, Spot] = [spotOf(cell, grid), spotOf(ground.iconCell(key), grid)];
  const icon: Spot = { x: was.x - at.x, y: was.y - at.y };

  useCardMotion({
    card: face, entrance, icon, leaving, tier, middleX: (grid.w - ICON_GAP) / 2,
    onArrived: (): void => { cardEntrances.delete(entranceOf(ground.id, key)); setArrived(true); },
    onLeft: (): void => tellCards({ kind: 'uncard', key }),
  });
  // On a phone a keyboard coming up over what was just made would be the sudden thing.
  useWriteAtOnce(box, entrance !== null && !phone);
  const sizing: CardResize = useCardSize({ ground, size: card.size, shown, box, card: face, tier, onSize: (size: CardSize): void => tellCards({ kind: 'size-card', key, size }) });

  const account: bigint | null = home?.account ?? null;
  const folder: string | null = home?.path ?? null;
  const path: string | null = item.file?.path ?? null;
  const on: PaneFile | null = useMemo((): PaneFile | null => (account === null || path === null ? null : {
    account, path, card: true, onMoved: (from: string, to: string): void => tellCards({ kind: 'file-moved', from, to, home: folder }),
  }), [account, path, folder, tellCards]);
  const outOfText = (event: KeyboardEvent<HTMLElement>): void => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); box.current?.focus({ preventScroll: true }); } };

  return (
    <>
      {sizing.landing !== null && <div aria-hidden="true" className="desk-land" data-testid="desk-land" style={{ ...boxAt({ key, cell }, ground), width: `${pxOf(sizing.landing, ground).w}px`, height: `${pxOf(sizing.landing, ground).h}px` }} />}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex, jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- a card is gone to, moved, renamed and deleted by keys as an icon is; they are the ground's (DeskGround.tsx) */}
      <div ref={box} role="group" aria-label={`${name}, widget`} tabIndex={0} className="desk-stands desk-card-box" data-key={key} data-kind="card" data-chosen={ground.chosen.keys.includes(key)} data-naming={ground.naming === key} data-testid="desk-card"
        style={boxAt({ key, cell }, ground)} onClick={(event): void => { if (onCard(event)) pointer.onIcon.click(key)(event); }} onDoubleClick={(event): void => { if (onCard(event)) pointer.onIcon.twice(); }}>
        <div ref={face} className="desk-card" style={{ transformOrigin: `${(grid.w - ICON_GAP) / 2}px ${ICON_MIDDLE_Y}px` }}>
          <div className="desk-card-head" title={name} data-testid="desk-card-head" onPointerDown={pointer.onIcon.press(key)}>
            <RecentGlyph icon={{ kind: 'file', fileName: name }} size={GLYPH} />
            <span className="desk-card-name">{name}</span>
            <button type="button" className="desk-card-back" aria-label={`Show ${name} as an icon`} title="Back to an icon" onPointerDown={own} onDoubleClick={own} onClick={(event): void => { event.stopPropagation(); ground.run({ kind: 'uncard', key }, null); }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" /></svg>
            </button>
          </div>
          {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- keeps what is done inside from the ground */}
          <div className="desk-card-body" data-testid="desk-card-body" onPointerDown={(event): void => { event.stopPropagation(); ground.choose(NONE_CHOSEN); }} onContextMenu={own} onKeyDown={outOfText}>
            {ports.appPane(card.appId, `${ground.id}#card-${card.id}`, on)}
          </div>
          <button type="button" className="desk-card-size" aria-label={`Size of ${name}, ${shown.c} by ${shown.r}`} aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" title="Drag to change the size" onPointerDown={sizing.press} {...sizing.on} onKeyDown={sizing.onKey} onClick={own} onDoubleClick={own} />
        </div>
        {(!arrived || leaving) && (
          <div aria-hidden="true" className="desk-icon desk-card-icon" data-leaving={leaving} style={{ left: `${icon.x}px`, top: `${icon.y}px`, width: `${grid.w - ICON_GAP}px`, height: `${grid.h - ICON_GAP}px` }}><RecentGlyph icon={{ kind: 'file', fileName: name }} size={ICON} /><DeskName name={name} /></div>
        )}
      </div>
    </>
  );
}

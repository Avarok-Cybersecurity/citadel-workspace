/**
 * What stands on the ground, in every look and on a phone: the icons on their grid, the names being
 * written, and the menu of whatever was pressed, by a right click, a long press or the menu key.
 * What it draws and what each thing does is the ground's model (ground-model.ts); pointers are
 * use-ground-pointer.ts. One icon at a time is in the tab order; the arrow keys go to the others.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type RefObject } from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { APPLE } from '@/lib/apple-keys';
import { keyRow, type GroundDo, type MenuItem } from '@/lib/desktop/desk-actions';
import { aimedAt, NONE_CHOSEN, pressed, stepped } from '@/lib/desktop/icon-choice';
import { cellAt, ICON_GAP, movedTo, spotOf, type Spot } from '@/lib/desktop/icon-grid';
import type { Cell } from '@/lib/desktop/window-types';
import { DeskGlyph, DeskName, FolderGlyph, RecentGlyph } from '../../DeskGlyph';
import type { GroundItem, GroundModel } from '../../ground-model';
import { lookRoot, useLook } from '../look-context';
import { IconNaming, startNaming } from './IconNaming';
import { AT_POINTER, MenuRows } from './MenuRows';
import { slideTo, useGroundPointer, type GroundPointer } from './use-ground-pointer';
import './ground.css';

const ARROWS: Readonly<Record<string, Cell>> = { ArrowLeft: { c: -1, r: 0 }, ArrowRight: { c: 1, r: 0 }, ArrowUp: { c: 0, r: -1 }, ArrowDown: { c: 0, r: 1 } };
const ICON: number = 44;
/** A key as the lists write it (desk-actions.ts). An Apple keyboard's Delete says "Backspace". */
const keyOf = (event: KeyboardEvent): string => (APPLE && event.key === 'Backspace' ? 'Delete' : event.ctrlKey || event.metaKey ? `Mod+${event.key.toUpperCase()}` : event.key);
const wantsMenu = (event: KeyboardEvent): boolean => event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);

interface DeskGroundProps { ground: GroundModel; phone: boolean }

export function DeskGround({ ground, phone }: DeskGroundProps): JSX.Element {
  const { items, layout, grid, chosen, choose, naming } = ground;
  const look: ReturnType<typeof useLook> = useLook();
  const room: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const band: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const pointer: GroundPointer = useGroundPointer(ground, room, band);
  const [onIcons, setOnIcons] = useState<boolean>(false);
  /** Where on the ground the menu was asked for: a thing made from it goes there. */
  const asked: MutableRefObject<Cell | null> = useRef<Cell | null>(null);
  const finger: MutableRefObject<{ readonly on: EventTarget; readonly x: number; readonly y: number } | null> = useRef<{ readonly on: EventTarget; readonly x: number; readonly y: number } | null>(null);
  const first: string | null = chosen.at ?? items[0]?.key ?? null;

  // The keyboard goes with the icon it is at, while it is on the ground at all.
  const { elementOf } = pointer;
  useEffect((): void => {
    const on: Element | null = document.activeElement;
    if (chosen.at === null || on === null || room.current?.contains(on) !== true || on instanceof HTMLInputElement) return;
    const icon: HTMLElement | null = elementOf(chosen.at);
    icon?.focus({ preventScroll: true });
    icon?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [chosen.at, elementOf]);

  /** The menu is the thing's under it: an icon's (it joins what is chosen, or is chosen), or the ground's. */
  const aim = (target: EventTarget, x: number, y: number): void => {
    const key: string | null = target instanceof Element ? target.closest<HTMLElement>('[data-key]')?.dataset.key ?? null : null;
    const box: DOMRect | undefined = room.current?.getBoundingClientRect();
    asked.current = key !== null || box === undefined || room.current === null ? null : cellAt({ x: x - box.left + room.current.scrollLeft, y: y - box.top + room.current.scrollTop }, grid);
    setOnIcons(key !== null);
    choose(key === null ? NONE_CHOSEN : aimedAt(chosen, key));
  };

  const opened = (open: boolean): void => {
    if (!open) return;
    pointer.menuOpened();
    // A long press names no event of its own: it is of whatever the finger went down on.
    if (finger.current !== null) aim(finger.current.on, finger.current.x, finger.current.y);
    finger.current = null;
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLInputElement || room.current?.contains(event.target as Node) !== true) return;
    const way: Cell | undefined = ARROWS[event.key];
    if (way !== undefined) {
      event.preventDefault();
      if (event.altKey) ground.place(movedTo(layout, chosen.keys, way, grid));
      else choose(stepped(chosen, layout, way, event.shiftKey));
      return;
    }
    if (event.key === ' ' && first !== null) { event.preventDefault(); choose(pressed(chosen, first, true)); return; }
    if (event.key === 'Escape' && chosen.keys.length > 0) { event.preventDefault(); event.stopPropagation(); choose(NONE_CHOSEN); return; }
    if (wantsMenu(event)) {
      event.preventDefault();
      // Of what is chosen; of the ground when nothing is.
      const on: HTMLElement | null = chosen.at === null ? room.current : event.target as HTMLElement;
      const at: DOMRect | undefined = on?.getBoundingClientRect();
      if (on === null || at === undefined) return;
      on.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + at.width / 2, clientY: at.top + ICON }));
      return;
    }
    const wanted: string = keyOf(event);
    // With nothing chosen yet, Enter opens the icon the keyboard is at.
    const row: MenuItem<GroundDo> | null = keyRow(ground.iconRows, wanted) ?? keyRow(ground.groundRows, wanted);
    if (row !== null) { event.preventDefault(); ground.run(row.do, null); }
    else if (wanted === 'Enter' && first !== null) { event.preventDefault(); ground.run({ kind: 'open', keys: [first] }, null); }
  };

  const rows: GroundModel['groundRows'] = onIcons ? ground.iconRows : ground.groundRows;
  const title: string = onIcons ? (chosen.keys.length > 1 ? `${chosen.keys.length} items` : items.find((i: GroundItem): boolean => i.key === chosen.at)?.name ?? '') : 'Desktop';
  const at = (cell: Cell): React.CSSProperties => { const spot: Spot = spotOf(cell, grid); return { width: `${grid.w - ICON_GAP}px`, height: `${grid.h - ICON_GAP}px`, transform: slideTo(spot) }; };
  return (
    <ContextMenu onOpenChange={opened}>
      <ContextMenuTrigger asChild>
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the ground itself: its icons are the controls, and every key they answer is heard here on its way up */}
        <div ref={room} className="desk-room" data-testid="desk-backdrop" data-scrolls={grid.scrolls} onKeyDown={onKey}
          onPointerDown={pointer.onGround.press} {...pointer.on}
          onContextMenu={(event: MouseEvent<HTMLDivElement>): void => { finger.current = null; aim(event.target, event.clientX, event.clientY); }}
          onPointerDownCapture={(event: PointerEvent<HTMLDivElement>): void => { finger.current = event.pointerType === 'touch' ? { on: event.target, x: event.clientX, y: event.clientY } : null; }}>
          <div role="listbox" aria-multiselectable="true" aria-label="Desktop icons" data-testid="desk-icons" style={{ height: `${grid.y + grid.rows * grid.h}px` }}>
            {items.map((item: GroundItem): JSX.Element | null => {
              const cell: Cell | undefined = layout.get(item.key);
              if (cell === undefined) return null;
              return (
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- its keys are the ground's, above
                <div key={item.key} role="option" aria-selected={chosen.keys.includes(item.key)} aria-label={item.kind === 'folder' ? `${item.name}, folder` : item.name} tabIndex={item.key === first ? 0 : -1} title={item.name}
                  className="desk-icon desk-stands" data-key={item.key} data-kind={item.kind} data-naming={naming === item.key} data-testid="desk-icon" style={at(cell)}
                  onPointerDown={pointer.onIcon.press(item.key)} onClick={pointer.onIcon.click(item.key)} onDoubleClick={pointer.onIcon.twice}>
                  {item.entry !== null ? <DeskGlyph entry={item.entry} size={ICON} /> : item.kind === 'folder' ? <FolderGlyph size={ICON} /> : <RecentGlyph icon={{ kind: 'file', fileName: item.name }} size={ICON} />}
                  <DeskName name={item.name} />
                </div>
              );
            })}
          </div>
          {pointer.lands.map((cell: Cell): JSX.Element => <div key={`${cell.c},${cell.r}`} aria-hidden="true" className="desk-land" data-testid="desk-land" style={at(cell)} />)}
          <div ref={band} hidden aria-hidden="true" className="desk-band" data-testid="desk-band" />
          {naming !== null && layout.has(naming) && <IconNaming key={naming} name={items.find((i: GroundItem): boolean => i.key === naming)?.name ?? ''} at={spotOf(layout.get(naming) as Cell, grid)} wide={grid.w - ICON_GAP} right={grid.x + grid.cols * grid.w} onDone={ground.named} />}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent {...lookRoot(look)} className="desk desk-menu desk-ground-menu" data-sheet={phone} data-testid={onIcons ? 'desk-icon-menu' : 'desk-ground-menu'}
        onCloseAutoFocus={(event: Event): void => { event.preventDefault(); if (naming !== null) startNaming(room.current); else if (first !== null) elementOf(first)?.focus({ preventScroll: true }); }}>
        {phone && <p className="desk-sheet-title">{title}</p>}
        <MenuRows rows={rows} kit={AT_POINTER} prefix={onIcons ? 'desk-icon' : 'desk-ground'} flat={phone} onDo={(what: GroundDo): void => ground.run(what, asked.current)} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

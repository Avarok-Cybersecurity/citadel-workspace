/**
 * A window's menus on a phone: a sheet from the foot of the screen, under the window's own name. A
 * menu in the list is the sheet's next page, with the way back at its head.
 */
import { useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { BarDo, BarMenu, BarRow } from '@/lib/desktop/bar/bar-menus';
import type { DeskEntry } from '../../../desk-entries';
import { DeskGlyph } from '../../../DeskGlyph';
import { lookRoot, useLook } from '../../look-context';
import { BarRowText } from './BarRows';

interface MenuSheetProps { open: boolean; onOpenChange: (open: boolean) => void; entry: DeskEntry; menu: BarMenu; onDo: (what: BarDo) => void }

export function MenuSheet({ open, onOpenChange, entry, menu, onDo }: MenuSheetProps): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  const [into, setInto] = useState<readonly string[]>([]);
  const page: { readonly label: string; readonly rows: readonly BarRow[] } = into.reduce((at: { readonly label: string; readonly rows: readonly BarRow[] }, id: string) => {
    const found: BarRow | undefined = at.rows.find((r: BarRow): boolean => r.kind === 'more' && r.id === id);
    return found?.kind === 'more' ? found : at;
  }, menu);
  const change = (to: boolean): void => { if (!to) setInto([]); onOpenChange(to); };
  return (
    <DialogPrimitive.Root open={open} onOpenChange={change}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-overlay bg-black/50" />
        <DialogPrimitive.Content {...lookRoot(look)} className="desk desk-sheet" aria-describedby={undefined}
          // The sheet itself takes the keyboard: a browser rings a row that is given it after a press too.
          onOpenAutoFocus={(event: Event): void => { event.preventDefault(); (event.currentTarget as HTMLElement).focus({ preventScroll: true }); }} data-testid="desk-menu-sheet">
          <span aria-hidden="true" className="desk-sheet-grab" />
          <div className="desk-sheet-head">
            {into.length > 0 ? <button type="button" className="desk-sheet-back" aria-label="Back" onClick={(): void => setInto(into.slice(0, -1))}><ChevronLeft aria-hidden className="h-[22px] w-[22px]" /></button> : <DeskGlyph entry={entry} size={30} />}
            <DialogPrimitive.Title className="min-w-0 truncate">{page.label}</DialogPrimitive.Title>
          </div>
          <div className="desk-sheet-list">
            {page.rows.map((row: BarRow, i: number): JSX.Element => row.kind === 'line' ? <hr key={`line-${i}`} className="desk-bar-line" />
              : row.kind === 'more' ? <button key={row.id} type="button" className="desk-sheet-row" onClick={(): void => setInto([...into, row.id])} data-testid={`desk-sheet-${row.id}`}><span aria-hidden="true" className="desk-bar-mark" /><span className="desk-bar-label">{row.label}</span><ChevronRight aria-hidden className="h-[18px] w-[18px] flex-none" /></button>
              : <button key={row.id} type="button" className="desk-sheet-row" aria-label={[row.label, row.mark === 'none' ? null : 'on', row.off ?? row.note].filter((part: string | null): part is string => part !== null).join(', ')} aria-disabled={row.off !== null} onClick={(): void => { if (row.off === null) { change(false); onDo(row.do); } }} data-testid={`desk-sheet-${row.id}`}><BarRowText row={{ ...row, keys: [] }} /></button>)}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The rows of a bar's menu: what each does, what is on or chosen, its keys as caps, and why not. */
import { Fragment } from 'react';
import { Check } from 'lucide-react';
import { APPLE } from '@/lib/apple-keys';
import type { BarDo, BarItem, BarRow } from '@/lib/desktop/bar/bar-menus';
import { DropdownMenuItem, DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import { lookRoot, useLook } from '../../look-context';

const CAPS: Readonly<Record<string, string>> = APPLE ? { Mod: '⌘', Alt: '⌥', Shift: '⇧' } : { Mod: 'Ctrl' };
/** A key as this device writes it. */
export const keyCap = (key: string): string => CAPS[key] ?? key;
export const BAR_MENU: string = 'desk desk-menu desk-bar-menu';

export function BarRowText({ row }: { row: Pick<BarItem, 'label' | 'mark' | 'note' | 'off' | 'keys'> }): JSX.Element {
  const said: string | null = row.off ?? row.note;
  return (
    <>
      <span aria-hidden="true" className="desk-bar-mark">{row.mark === 'tick' ? <Check className="h-[16px] w-[16px]" /> : row.mark === 'radio' ? <i /> : null}</span>
      <span className="desk-bar-label">{row.label}</span>
      {row.mark !== 'none' && <span className="sr-only">, on</span>}
      {said !== null && said !== '' && <span className="desk-bar-note">{said}</span>}
      {row.keys.length > 0 && <span aria-hidden="true" className="desk-bar-keys">{row.keys.map((k: string): JSX.Element => <kbd key={k}>{keyCap(k)}</kbd>)}</span>}
    </>
  );
}

export function BarRows({ rows, onDo }: { rows: readonly BarRow[]; onDo: (what: BarDo) => void }): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  return (
    <>
      {rows.map((row: BarRow, i: number): JSX.Element => {
        if (row.kind === 'line') return <DropdownMenuSeparator key={`line-${i}`} className="desk-bar-line" />;
        if (row.kind === 'item') return (
          <DropdownMenuItem key={row.id} className="desk-bar-row" aria-disabled={row.off !== null} onSelect={(event: Event): void => { if (row.off === null) onDo(row.do); else event.preventDefault(); }} data-testid={`desk-bar-${row.id}`}>
            <BarRowText row={row} />
          </DropdownMenuItem>
        );
        return (
          <Fragment key={row.id}>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="desk-bar-row" data-testid={`desk-bar-${row.id}`}><BarRowText row={{ label: row.label, mark: 'none', note: null, off: null, keys: [] }} /></DropdownMenuSubTrigger>
              <DropdownMenuPortal><DropdownMenuSubContent {...lookRoot(look)} sideOffset={2} alignOffset={-6} collisionPadding={8} className={BAR_MENU} data-testid={`desk-bar-${row.id}-menu`}><BarRows rows={row.rows} onDo={onDo} /></DropdownMenuSubContent></DropdownMenuPortal>
            </DropdownMenuSub>
          </Fragment>
        );
      })}
    </>
  );
}

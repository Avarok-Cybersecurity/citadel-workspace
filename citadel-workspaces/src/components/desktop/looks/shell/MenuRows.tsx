/**
 * The one way a list of actions (lib/desktop/desk-actions.ts) is drawn as a menu, whichever kind of
 * menu it is in: under the pointer or under a button (`kit`). A row that cannot be done just now
 * stays, says why, and can be reached and read; choosing it does nothing and leaves the menu open.
 */
import { Fragment, type ReactNode } from 'react';
import { ContextMenuItem, ContextMenuPortal, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from '@/components/ui/context-menu';
import { DropdownMenuItem, DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import { APPLE } from '@/lib/apple-keys';
import type { MenuGlyphName, MenuItem, MenuRow } from '@/lib/desktop/desk-actions';
import { lookRoot, useLook } from '../look-context';
import { MenuGlyph } from './MenuGlyph';

export const AT_POINTER = { Item: ContextMenuItem, Line: ContextMenuSeparator, Portal: ContextMenuPortal, Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger, SubContent: ContextMenuSubContent } as const;
export const UNDER_BUTTON = { Item: DropdownMenuItem, Line: DropdownMenuSeparator, Portal: DropdownMenuPortal, Sub: DropdownMenuSub, SubTrigger: DropdownMenuSubTrigger, SubContent: DropdownMenuSubContent } as const;
type MenuKit = typeof AT_POINTER | typeof UNDER_BUTTON;

const ROW: string = 'desk-menu-item';
/** A key as this device writes it. */
const keyText = (key: string): string => key.replace('Mod+', APPLE ? '⌘' : 'Ctrl ').replace(/^Delete$/, APPLE ? '⌫' : 'Del');

function RowText({ glyph, label, hint, keys }: { glyph: MenuGlyphName | null; label: string; hint: string | null; keys: string | null }): JSX.Element {
  return (
    <>
      {glyph !== null && <MenuGlyph name={glyph} />}
      <span className="flex min-w-0 flex-1 flex-col"><span className="truncate" data-menu-label>{label}</span>{hint !== null && <span className="desk-menu-hint">{hint}</span>}</span>
      {keys !== null && <kbd className="desk-menu-key" aria-hidden="true">{keyText(keys)}</kbd>}
    </>
  );
}

interface MenuRowsProps<D> {
  rows: readonly MenuRow<D>[];
  kit: MenuKit;
  /** What each row's test id starts with: `<prefix>-<id>`. */
  prefix: string;
  /** Rows inside a row stand under it instead of opening beside it: a phone has no room at its side. */
  flat: boolean;
  onDo: (what: D) => void;
}

export function MenuRows<D>({ rows, kit, prefix, flat, onDo }: MenuRowsProps<D>): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  const { Item, Line, Portal, Sub, SubTrigger, SubContent } = kit;
  const row = (r: MenuItem<D>): ReactNode => (
    <Item key={r.id} className={ROW} aria-disabled={r.off !== null} data-danger={r.danger} onSelect={(event: Event): void => { if (r.off === null) onDo(r.do); else event.preventDefault(); }} data-testid={`${prefix}-${r.id}`}>
      <RowText glyph={r.glyph} label={r.label} hint={r.off ?? r.hint} keys={r.key} />
    </Item>
  );
  return (
    <>
      {rows.map((r: MenuRow<D>, i: number): ReactNode => {
        if (r.kind === 'line') return <Line key={`line-${i}`} />;
        if (r.kind === 'item') return row(r);
        const off: MenuItem<D> = { kind: 'item', id: r.id, label: r.label, hint: null, glyph: r.glyph, key: null, off: r.off, danger: false, do: r.rows[0].do };
        if (r.off !== null) return row(off);
        if (flat) return <Fragment key={r.id}><p className="desk-menu-group" data-testid={`${prefix}-${r.id}`}>{r.label}</p>{r.rows.map(row)}</Fragment>;
        return (
          <Sub key={r.id}>
            <SubTrigger className={ROW} data-testid={`${prefix}-${r.id}`}><RowText glyph={r.glyph} label={r.label} hint={null} keys={null} /></SubTrigger>
            {/* Outside the menu it opens from, which would cut it off at its own edge. */}
            <Portal><SubContent {...lookRoot(look)} className="desk desk-menu desk-ground-menu" data-testid={`${prefix}-${r.id}-menu`}>{r.rows.map(row)}</SubContent></Portal>
          </Sub>
        );
      })}
    </>
  );
}

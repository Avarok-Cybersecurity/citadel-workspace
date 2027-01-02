/** Over the list: which rows, a search in them, what can be done with the one chosen, and the columns. */
import { useEffect, useRef, type RefObject } from 'react';
import { Info, Search } from 'lucide-react';
import { useWritingAssistantOptOut } from '@/hooks/use-writing-assistant-opt-out';
import { COLUMN_IDS, COLUMNS, type ColumnId, type Laid, type Room } from '@/lib/desktop/task-manager/columns';
import { FILTERS } from '@/lib/desktop/task-manager/menus';
import { rowWords, type Filter, type TaskRow } from '@/lib/desktop/task-manager/rows';
import type { ViewDo, ViewState } from '@/lib/desktop/task-manager/view-state';
import { Columns3 } from '../desktop-icons';
import { ActButton, type RowButton } from './row-acts';

export interface TaskToolsProps {
  state: ViewState; room: Room; counts: Readonly<Record<Filter, number>>; /** How many are listed. */ shown: number; chosen: TaskRow | null; buttons: readonly RowButton[]; laid: Laid;
  search: RefObject<HTMLInputElement>; act: (what: ViewDo) => void;
}

function ColumnList({ laid, act }: Pick<TaskToolsProps, 'laid' | 'act'>): JSX.Element {
  const box: RefObject<HTMLFieldSetElement> = useRef<HTMLFieldSetElement>(null);
  useEffect((): (() => void) => {
    box.current?.querySelector('input')?.focus();
    const outside = (event: PointerEvent): void => { if (event.target instanceof Element && box.current?.contains(event.target) === false && event.target.closest('[data-testid="tm-columns"]') === null) act({ kind: 'columns', open: false }); };
    document.addEventListener('pointerdown', outside);
    return (): void => document.removeEventListener('pointerdown', outside);
  }, [act]);
  return (
    <fieldset ref={box} className="tm-pop tm-cols" data-testid="tm-column-list">
      <legend>Columns</legend>
      {COLUMN_IDS.map((id: ColumnId): JSX.Element => {
        const hidden: boolean = laid.hidden.includes(id);
        const on: boolean = hidden || laid.ids.includes(id);
        return <label key={id}><input type="checkbox" checked={on} onChange={(): void => act({ kind: 'column', id, on: !on })} /><span>{COLUMNS[id].label}</span>{hidden && <small>too narrow</small>}</label>;
      })}
    </fieldset>
  );
}

export function TaskTools({ state, room, counts, shown, chosen, buttons, laid, search, act }: TaskToolsProps): JSX.Element {
  const quiet: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: false });
  const tight: boolean = room === 'narrow' || room === 'phone';
  const named: string = chosen === null ? rowWords(shown) : [chosen.app, chosen.open].filter((s: string): boolean => s !== '').join(' · ');
  return (
    <div className="tm-tools">
      <div className="tm-segs" role="group" aria-label="Which rows">
        {FILTERS.map(({ id, label }): JSX.Element => <button key={id} type="button" className="tm-seg" aria-pressed={state.filter === id} onClick={(): void => act({ kind: 'filter', to: id })} data-testid={`tm-show-${id}`}>{label}{!tight && <i>{counts[id]}</i>}</button>)}
      </div>
      {room !== 'phone' && <label className="tm-find"><Search aria-hidden /><input ref={search} type="text" {...quiet} placeholder={tight ? 'Search' : 'Search apps'} aria-label="Search apps" value={state.find} onChange={(e): void => act({ kind: 'find', text: e.target.value })} data-testid="tm-search" /></label>}
      {!tight && <><span className="tm-chosen" title={named}>{named}</span></>}
      {room !== 'phone' && <button type="button" className="tm-act" aria-pressed={state.details !== null} aria-disabled={chosen === null} title={chosen === null ? 'Choose a row first' : 'Details'} onClick={(): void => { if (chosen !== null) act({ kind: 'details', id: state.details === null ? chosen.id : null }); }} data-testid="tm-act-details"><Info aria-hidden /><span>Details</span></button>}
      {!tight && buttons.map((b: RowButton): JSX.Element => <ActButton key={b.id} button={b} />)}
      {!tight && <button type="button" className="tm-act tm-only-icon" aria-label="Columns" title="Columns" aria-expanded={state.columnsOpen} onClick={(): void => act({ kind: 'columns', open: !state.columnsOpen })} data-testid="tm-columns"><Columns3 aria-hidden /></button>}
      {state.columnsOpen && <ColumnList laid={laid} act={act} />}
    </div>
  );
}

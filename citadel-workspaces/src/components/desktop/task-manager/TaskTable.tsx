/** The list: a row for the desktop, one for each running app and one for each suspended. A press chooses a row, two open its details. */
import { Fragment, type CSSProperties } from 'react';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { COLUMNS, type ColumnId, type Laid, type PageId, type SortBy } from '@/lib/desktop/task-manager/columns';
import { figureWords, type Figure } from '@/lib/desktop/task-manager/figure';
import { othersOf } from '@/lib/desktop/task-manager/hosts';
import { emptyOf, type Empty, type Sort, type TaskRow } from '@/lib/desktop/task-manager/rows';
import type { ViewDo } from '@/lib/desktop/task-manager/view-state';
import { HostCell } from './HostBar';
import { TaskHosts } from './TaskHosts';
import { openOf, rowName, silentWords, TaskGlyph, type Glyphs } from './TaskName';

interface TaskTableProps { rows: readonly TaskRow[]; laid: Laid; sort: Sort; selected: string | null; glyphs: Glyphs; page: PageId; find: string; /** The row under which its computers are listed. */ opened: string | null; flags: boolean; onStop: (row: TaskRow, host: string) => void; act: (what: ViewDo) => void }

function Head({ by, label, aside = '', sort, act }: { by: SortBy; label: string; /** Said smaller after it. */ aside?: string; sort: Sort; act: (what: ViewDo) => void }): JSX.Element {
  const on: boolean = sort.by === by;
  const Arrow: typeof ChevronDown = sort.dir < 0 ? ChevronDown : ChevronUp;
  return <div role="columnheader" aria-sort={!on ? 'none' : sort.dir < 0 ? 'descending' : 'ascending'} className={by === 'host' ? 'tm-h tm-hosth' : 'tm-h'}><button type="button" onClick={(): void => act({ kind: 'sort', by })}><span>{label}</span>{on && <Arrow aria-hidden />}{aside !== '' && <small>{aside}</small>}</button></div>;
}

/** A figure on its way is a grey bar, and is said in words. */
function Cell({ figure, column, main }: { figure: Figure; column: ColumnId; main: boolean }): JSX.Element {
  const words: string = figureWords(figure, COLUMNS[column].unit);
  return <div role="cell" className="tm-c" data-kind={figure.kind} data-main={main} title={figure.kind === 'is' ? undefined : words}>{figure.kind === 'waiting' ? <><i className="tm-wait" aria-hidden="true" /><span className="sr-only">{words}</span></> : words}</div>;
}

export function TaskTable({ rows, laid, sort, selected, glyphs, page, find, opened, flags, onStop, act }: TaskTableProps): JSX.Element {
  const empty: Empty = emptyOf(page, find);
  const first: string | undefined = rows.some((r: TaskRow): boolean => r.id === selected) ? selected ?? undefined : rows[0]?.id;
  return (
    <div className="tm-table" role="table" aria-label="What runs" aria-rowcount={rows.length + 1} style={{ '--tm-cols': laid.template } as CSSProperties}>
      <div role="rowgroup"><div role="row" className="tm-hr"><Head by="app" label="App" sort={sort} act={act} />{laid.ids.map((c: ColumnId): JSX.Element => <Head key={c} by={c} label={COLUMNS[c].label} sort={sort} act={act} />)}<Head by="host" label={flags ? 'Resource Host' : 'Host'} aside={laid.hostWords ? 'share of compute time' : ''} sort={sort} act={act} /></div></div>
      <div role="rowgroup" className="tm-rows" data-testid="tm-rows">
        {rows.map((r: TaskRow): JSX.Element => {
          const open: string = openOf(r);
          const wide: boolean = opened === r.id;
          return (
            <Fragment key={r.id}>
            <div role="row" className="tm-r" data-kind={r.kind} data-chosen={r.id === selected} aria-selected={r.id === selected} data-testid="tm-row">
              <div role="cell" className="tm-app">
                <button type="button" className="tm-rb" data-row={r.id} aria-pressed={r.id === selected} tabIndex={r.id === first ? 0 : -1} aria-label={rowName(r)}
                  onClick={(): void => act({ kind: 'select', id: r.id })} onDoubleClick={(): void => act({ kind: 'details', id: r.id })} />
                {othersOf(r.hosts).length > 0 && <button type="button" className="tm-tw" tabIndex={-1} aria-expanded={wide} aria-label={`The computers that work for ${r.app}`} onClick={(): void => act({ kind: 'hosts', id: wide ? null : r.id })} data-testid="tm-twist"><ChevronRight aria-hidden /></button>}
                <TaskGlyph row={r} glyphs={glyphs} size={22} />
                <span className="tm-nm" aria-hidden="true" title={open === '' ? r.app : `${r.app} · ${open}`}><b>{r.app}</b><span>{open}</span></span>
                {r.silent !== null && <span className="tm-flag" data-silent aria-hidden="true">{silentWords(r)}</span>}
                {flags && r.kind !== 'running' && <span className="tm-flag" aria-hidden="true">{r.kind === 'suspended' ? 'Suspended' : 'estimate'}</span>}
              </div>
              {laid.ids.map((c: ColumnId): JSX.Element => <Cell key={c} figure={r.figures[c]} column={c} main={c === sort.by} />)}
              <HostCell hosts={r.hosts} words={laid.hostWords} />
            </div>
            {wide && <div role="row"><div role="cell" aria-colspan={laid.ids.length + 2}><TaskHosts row={r} onStop={(host: string): void => onStop(r, host)} /></div></div>}
            </Fragment>
          );
        })}
      </div>
      {rows.length === 0 && <div className="tm-empty"><b>{empty.head}</b><span>{empty.text}</span></div>}
    </div>
  );
}

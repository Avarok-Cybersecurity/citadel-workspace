/**
 * The Task Manager: what runs on this person's desktops and what it takes, and what can be done with
 * it. Only what this page runs or this person suspended is in it. What is read, and how often, is
 * use-tasks.ts; what is said of it is lib/desktop/task-manager.
 */
import { useCallback, useId, useReducer, useRef, type Dispatch, type KeyboardEvent, type RefObject } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { laidOut, roomOf, stacks, type Laid, type Room } from '@/lib/desktop/task-manager/columns';
import type { NameOf } from '@/lib/desktop/task-manager/hosts';
import { taskMenus, type RowActs } from '@/lib/desktop/task-manager/menus';
import { footOf, tilesOf, type Foot, type World } from '@/lib/desktop/task-manager/pages';
import { counted, listed, rowWords, sortFor, suspendedRow, type Sort, type TaskRow } from '@/lib/desktop/task-manager/rows';
import { FIRST_VIEW, keyed, standing, viewReducer, type Keyed, type ViewDo, type ViewState } from '@/lib/desktop/task-manager/view-state';
import type { SuspendedBox } from '../use-app-windows';
import { useOwnMenus } from '../use-own-menus';
import { buttonsFor, type RowButton } from './row-acts';
import type { RunningApp, TaskDesk } from './task-desk';
import type { StorageRead, TaskPorts } from './task-ports';
import { glyphsOf, readingsOf, taskRows } from './task-rows';
import { TaskAsk } from './TaskAsk';
import { TaskCards } from './TaskCards';
import { TaskDetails } from './TaskDetails';
import { TaskFoot } from './TaskFoot';
import { TaskGraph } from './TaskGraph';
import type { Glyphs } from './TaskName';
import { TaskTable } from './TaskTable';
import { TaskTiles } from './TaskTiles';
import { TaskTools } from './TaskTools';
import { HostKey } from './HostBar';
import { WorkMap } from './WorkMap';
import { useTasks, type Tasks } from './use-tasks';
import { useTaskWidth } from './use-task-width';
import './task-manager.css';
import './task-parts.css';
import './host-parts.css';

export interface TaskManagerProps { readonly desk: TaskDesk }

export function TaskManager({ desk, ports }: TaskManagerProps & { ports: TaskPorts }): JSX.Element {
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const search: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const panel: string = useId();
  const [view, act]: [ViewState, Dispatch<ViewDo>] = useReducer(viewReducer, FIRST_VIEW);
  const tasks: Tasks = useTasks(ports, root, view.pace, { account: desk.account, running: desk.running.map((r: RunningApp): string => r.key) });
  const nameOf: NameOf = ports.useNames();
  const storage: StorageRead = ports.useStorage(desk.account);
  const width: number = useTaskWidth(root);
  const mobile: boolean = useIsMobile();
  const room: Room = roomOf(width, mobile);

  const rows: readonly TaskRow[] = taskRows(desk, readingsOf(desk, tasks, storage), tasks.known.apps ?? null, nameOf, tasks.at ?? 0);
  const state: ViewState = standing(view, rows);
  const sort: Sort = sortFor(state.page, state.sort);
  const shown: readonly TaskRow[] = listed(rows, { page: state.page, filter: state.filter, find: state.find, sort });
  const glyphs: Glyphs = glyphsOf(desk);
  const laid: Laid = laidOut({ page: state.page, chosen: state.chosen, room, width, details: state.details !== null });
  const rowOf = (id: string | null): TaskRow | null => rows.find((r: TaskRow): boolean => r.id === id) ?? null;
  const [chosen, detailed, asked]: readonly (TaskRow | null)[] = [rowOf(state.selected), rowOf(state.details), rowOf(state.asking)];
  const world: World = { machine: tasks.known.machine ?? { kind: 'asking' }, storage: storage.now, history: tasks.history, net: tasks.net.answer, rows };
  const foot: Foot = footOf(state.page, world);

  const appOf = (row: TaskRow, run: (app: RunningApp) => void): void => desk.running.filter((r: RunningApp): boolean => r.key === row.id).forEach(run);
  const boxOf = (row: TaskRow, run: (box: SuspendedBox) => void): void => desk.suspended.filter((b: SuspendedBox): boolean => suspendedRow(b.entry.id) === row.id).forEach(run);
  const acts: RowActs = {
    suspend: (row: TaskRow): void => appOf(row, (a: RunningApp): void => a.suspend()), close: (row: TaskRow): void => appOf(row, (a: RunningApp): void => a.close()), show: (row: TaskRow): void => appOf(row, (a: RunningApp): void => a.show()),
    stopWork: (row: TaskRow, hosts: readonly string[]): void => ports.stopWork(row.id, hosts),
    resume: (row: TaskRow): void => boxOf(row, ({ entry, card }: SuspendedBox): void => { if (card.can === 'resume') desk.resume(entry); else if (card.can === 'save') desk.save(entry); else desk.install(entry); }),
  };
  const ask = (row: TaskRow): void => act({ kind: 'ask', id: row.id });
  const toRow = (id: string | null): void => { requestAnimationFrame((): void => (root.current?.querySelector<HTMLElement>(id === null ? '[data-row][tabindex="0"]' : `[data-row=${CSS.escape(id)}]`) ?? root.current)?.focus({ preventScroll: id === null })); };
  useOwnMenus(taskMenus({ state, asked: [...laid.ids, ...laid.hidden], chosen, act, acts }));

  const does = (what: Keyed): void => {
    if (what.kind === 'to-search') { search.current?.focus(); return; }
    act(what);
    if (what.kind === 'select') toRow(what.id);
    else if (what.kind === 'ask' && what.id === null) toRow(state.selected);
    else if (what.kind === 'columns') root.current?.querySelector<HTMLElement>('[data-testid="tm-columns"]')?.focus();
    else if (what.kind === 'details' && what.id === null) toRow(state.selected);
    else if (what.kind === 'hosts') toRow(what.id ?? state.selected);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const { key, target } = event;
    if (!(target instanceof Element) || !event.currentTarget.contains(target) || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || key === 'Tab' || /^F\d/.test(key)) return;
    // What is typed is the field's, and what a control does with a key is the control's: neither is a key of the window's menus.
    event.stopPropagation();
    if (target === search.current && key === 'Escape') { event.preventDefault(); act({ kind: 'find', text: '' }); toRow(null); return; }
    if (key !== 'Escape' && (target instanceof HTMLInputElement || state.asking !== null || (target.closest('button') !== null && !target.hasAttribute('data-row') && !/^[1-6/]$/.test(key)))) return;
    const what: Keyed | null = keyed(key, state, shown);
    if (what === null) return;
    event.preventDefault();
    does(what);
  };
  const closeDetails: () => void = (): void => does({ kind: 'details', id: null });
  const onPage: (to: ViewState['page']) => void = useCallback((to: ViewState['page']): void => act({ kind: 'page', to }), []);
  const buttons: readonly RowButton[] = buttonsFor(chosen, acts, ask);
  const whole: boolean = (room === 'phone' || room === 'narrow') && detailed !== null;

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- its rows and controls take the keyboard; this hears the keys that are about the list, on their way up
    <div ref={root} className="tm" data-room={room} data-page={state.page} data-beside={detailed !== null && !whole} data-stacked={stacks(width, mobile)} tabIndex={-1} onKeyDown={onKey} data-testid="task-manager">
      {whole && detailed !== null ? <TaskDetails row={detailed} glyphs={glyphs} buttons={buttonsFor(detailed, acts, ask)} whole onStop={(host: string): void => acts.stopWork(detailed, [host])} onClose={closeDetails} /> : width > 0 && (
        <>
          <TaskTiles tiles={tilesOf(world)} page={state.page} panel={panel} onPage={onPage} />
          <TaskTools state={state} room={room} counts={counted(rows)} shown={shown.length} chosen={chosen} buttons={buttons} laid={laid} search={search} act={act} />
          <div className="tm-body" id={panel} role="tabpanel" aria-label={foot.title}>
            {room === 'phone' ? <>{foot.graph.kind === 'map' ? <WorkMap helpers={foot.graph.helpers} about={foot.about} list /> : <TaskGraph foot={foot} history={tasks.history} />}{state.page === 'work' && shown.length > 0 && <h3 className="tm-sent">Apps that sent work out</h3>}<TaskCards rows={shown} page={state.page} glyphs={glyphs} onOpen={(id: string): void => act({ kind: 'details', id })} /></> : (
              <div className="tm-main">
                <TaskTable rows={shown} laid={laid} sort={sort} selected={state.selected} glyphs={glyphs} page={state.page} find={state.find} opened={state.opened} flags={room !== 'narrow'} onStop={(row: TaskRow, host: string): void => acts.stopWork(row, [host])} act={act} />
                <div className="tm-keyrow"><span>{rowWords(shown.length)}{shown.length !== rows.length && ` of ${rows.length}`} · only your own apps are listed</span><HostKey /></div>
                <TaskFoot foot={foot} tight={room === 'narrow'} history={tasks.history} />
              </div>
            )}
            {detailed !== null && <TaskDetails row={detailed} glyphs={glyphs} buttons={buttonsFor(detailed, acts, ask)} whole={false} onStop={(host: string): void => acts.stopWork(detailed, [host])} onClose={closeDetails} />}
          </div>
        </>
      )}
      {asked !== null && <TaskAsk row={asked} phone={room === 'phone'} onKeep={(): void => does({ kind: 'ask', id: null })} onThrow={(): void => { boxOf(asked, ({ entry }: SuspendedBox): void => desk.drop(entry)); act({ kind: 'details', id: null }); act({ kind: 'ask', id: null }); toRow(null); }} />}
    </div>
  );
}

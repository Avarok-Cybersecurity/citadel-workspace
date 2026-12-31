/**
 * Ledge's chrome: a taskbar on a plate. The workspace's mark opens the menu; then the open
 * windows, grouped by the task each was put in with the task's name before its buttons (windows in
 * no task come first, unnamed); then Tidy, which lays the shown windows side by side in one
 * press; then the tools' place and the time. Tasks are the person's own, kept with their desktop.
 */
import { groupedByTask, type TaskGroup } from '@/lib/desktop/window-tasks';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import type { DeskChromeProps } from '../desk-look';
import { LookGlyph } from '../look-context';
import { StripMarks } from '../shell/StripMarks';
import { DeskMenu } from '../shell/DeskMenu';
import { DeskSearch } from '../shell/DeskSearch';
import type { MapStep } from '@/lib/desktop/desk-map';

const groupName = (group: TaskGroup): string => (group.task === null ? 'Open windows in no task' : `Task: ${group.task.name}`);

/** Where this desktop is, over the ground's first band: each space on the way is a way to its desktop; the last is this one. */
export function LedgePath({ path, onDesk }: DeskChromeProps): JSX.Element | null {
  if (path.length === 0) return null;
  return (
    <nav className="desk-path" aria-label="Where this desktop is" data-testid="desk-path">
      {path.map((step: MapStep, i: number): JSX.Element => (
        i === path.length - 1
          ? <span key={step.nodeId} className="desk-crumb" aria-current="page" data-testid="desk-crumb-here"><span>{step.name}</span></span>
          : <button key={step.nodeId} type="button" className="desk-crumb" title={`${step.name}: go to its desktop`} onClick={(): void => onDesk(step.nodeId)} data-testid="desk-crumb"><span>{step.name}</span></button>
      ))}
    </nav>
  );
}

export function LedgeBar({ state, entryOf, dispatch, mark, clock, personName, recents, onPlace, entries, onOpen, strip, org }: DeskChromeProps): JSX.Element {
  return (
    <nav className="desk-taskbar" aria-label="Taskbar" data-testid="desk-taskbar">
      <DeskMenu side="top" align="start" personName={personName} recents={recents} onPlace={onPlace}
        trigger={<button type="button" className="desk-start" data-testid="desk-start" aria-label="Apps and places" title="Apps and places">{mark}</button>} />
      <DeskSearch entries={entries} onOpen={onOpen} side="top" />
      <div className="desk-groups" data-testid="desk-groups">
        {groupedByTask(state).map((group: TaskGroup): JSX.Element => (
          <div key={group.task?.id ?? 'none'} className="desk-group" role="group" aria-label={groupName(group)} data-testid="desk-group">
            {group.task !== null && <span className="desk-group-name" aria-hidden="true" title={group.task.name}>{group.task.name}</span>}
            <div className="desk-group-row">
              {group.windows.map((win: DeskWindow): JSX.Element => {
                const entry: DeskEntry = entryOf(win);
                return (
                  <button key={win.id} type="button" className="desk-task" aria-pressed={state.focused === win.id && !win.minimised} title={entry.name} data-testid={`desk-task-${win.id}`} onClick={(): void => dispatch({ kind: 'switch', id: win.id })}>
                    <span><DeskGlyph entry={entry} size={30} /><span className="min-w-0 truncate">{entry.name}</span></span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <button type="button" className="desk-tool" aria-label="Tidy: lay the windows side by side" title="Tidy" data-testid="desk-tidy" onClick={(): void => dispatch({ kind: 'tidy' })}><LookGlyph name="tidy" size={20} /></button>
      <StripMarks strip={strip} org={org} />
      <div className="desk-tray" data-testid="desk-tray">
        <div data-desk-slot="tools" className="flex items-center gap-[2px]" />
        <time aria-label={`The time is ${clock}`}>{clock}</time>
      </div>
    </nav>
  );
}

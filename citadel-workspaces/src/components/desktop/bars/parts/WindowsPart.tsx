/**
 * The open windows in a bar, as the model laid them out: the windows of each task together with
 * the task's name before them (windows in no task first, unnamed), an app's windows as one box
 * with their number where the bar had to put them together, and "+n" for those it had no room
 * for. Which carry a name, and how wide each is, was decided before this was drawn (bar-fit.ts).
 */
import type { BarModel } from '@/lib/desktop/bars/bar-model';
import { shownName, type LaidItem, type LaidRun } from '@/lib/desktop/bars/bar-fit';
import { stackWords, type BarWindow } from '@/lib/desktop/bars/bar-state';
import type { DeskWindow } from '@/lib/desktop/window-types';
import { LAUNCHER_ENTRY, type DeskEntry } from '../../desk-entries';
import type { DeskChromeProps } from '../../looks/desk-look';
import { WindowBox } from './WindowBox';
import { WindowList } from './WindowList';
import type { WindowFace } from './window-face';

const runName = (run: LaidRun, tasked: boolean): string => (run.task !== null ? `Task: ${run.task.name}` : tasked ? 'Open windows in no task' : 'Open windows');

export function WindowsPart({ shell, model, plate, face: Face }: { shell: DeskChromeProps; model: BarModel; plate: number; face: WindowFace }): JSX.Element {
  const { state, entryOf, dispatch, org } = shell;
  const { layout } = model;
  // A window the model names is one of the desktop's: the launcher's entry stands in only for the frame in which one has just gone.
  const entry = (id: number): DeskEntry => { const win: DeskWindow | undefined = state.windows.find((w: DeskWindow): boolean => w.id === id); return win === undefined ? LAUNCHER_ENTRY : entryOf(win); };
  const press = (id: number): void => dispatch({ kind: 'switch', id });
  const tasked: boolean = layout.runs.some((run: LaidRun): boolean => run.task !== null);
  return (
    <div className="sb-wins" data-testid="desk-groups">
      {layout.runs.map((run: LaidRun): JSX.Element => (
        <div key={run.task?.id ?? 'none'} className="sb-run" role="group" aria-label={runName(run, tasked)} data-testid="desk-group">
          {run.task !== null && <span className="sb-run-name" aria-hidden="true" title={run.task.name} style={{ width: `${run.nameWidth}px` }}>{run.task.name}</span>}
          {run.items.map((item: LaidItem): JSX.Element => (item.kind === 'window'
            ? <WindowBox key={item.window.id} window={item.window} entry={entry(item.window.id)} named={item.named} off={org.open} plate={plate} face={Face} onPress={press} />
            : (
              <WindowList key={item.stack.app} windows={item.stack.windows} entryOf={entry} words={stackWords(item.stack)} tip={`${item.stack.appName} · ${item.stack.windows.length} windows`} standing={item.stack.standing} named={item.named} off={org.open} testid={`desk-stack-${item.stack.windows[0].id}`} onPress={press}>
                <Face ids={item.stack.windows.map((w: BarWindow): number => w.id)} entry={entry(item.stack.windows[0].id)} plate={plate} />
                {item.named && <span className="sb-win-name">{shownName(item)}</span>}
                <b className="sb-count" aria-hidden="true">{item.stack.windows.length}</b>
              </WindowList>
            )))}
        </div>
      ))}
      {layout.rest.length > 0 && (
        <WindowList windows={layout.rest} entryOf={entry} words={`${layout.rest.length} more ${layout.rest.length === 1 ? 'window' : 'windows'}`} tip={`${layout.rest.length} more`} standing={layout.rest.some((w: BarWindow): boolean => w.standing === 'asking') ? 'asking' : 'open'} named={false} off={org.open} testid="desk-task-more" onPress={press}>
          <b className="sb-count" data-more="true" aria-hidden="true">+{layout.rest.length}</b>
        </WindowList>
      )}
    </div>
  );
}

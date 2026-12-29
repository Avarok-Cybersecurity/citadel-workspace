/**
 * The taskbar: the menu's button, a button for every open window (pressed for the one in front;
 * pressing it puts that window away, pressing another brings it forward), and at the end the
 * desktop's tools and the time. The tools' place is kept for what comes later (showing your
 * pointer to others, lending your desktop); nothing is drawn in it until it does something.
 */
import type { ReactNode } from 'react';
import type { DeskAction, DeskState, DeskWindow } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';

interface TaskbarProps {
  state: DeskState;
  entryOf: (win: DeskWindow) => DeskEntry;
  dispatch: (action: DeskAction) => void;
  /** The menu and its button (StartMenu). */
  start: ReactNode;
  /** The time, as the person reads it. */
  clock: string;
}

export function Taskbar({ state, entryOf, dispatch, start, clock }: TaskbarProps): JSX.Element {
  // In the order they were opened: a button does not jump when its window comes to the front.
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  return (
    <nav className="desk-bar desk-taskbar" aria-label="Taskbar" data-testid="desk-taskbar">
      {start}
      <div className="flex min-w-0 flex-1 items-stretch gap-[4px] overflow-hidden" role="group" aria-label="Open windows">
        {inOrder.map((win: DeskWindow): JSX.Element => {
          const entry: DeskEntry = entryOf(win);
          const front: boolean = state.focused === win.id && !win.minimised;
          return (
            <button key={win.id} type="button" className="desk-task" aria-pressed={front} title={entry.name} data-testid={`desk-task-${win.id}`} onClick={(): void => dispatch({ kind: 'switch', id: win.id })}>
              <span><DeskGlyph entry={entry} size={18} /><span className="min-w-0 truncate">{entry.name}</span></span>
            </button>
          );
        })}
      </div>
      <div className="desk-tray" data-testid="desk-tray">
        <div data-desk-slot="tools" className="flex items-center gap-[2px]" />
        <time aria-label={`The time is ${clock}`}>{clock}</time>
      </div>
    </nav>
  );
}

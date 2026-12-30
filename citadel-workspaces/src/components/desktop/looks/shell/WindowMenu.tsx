/**
 * A window's own menu, under its icon at the title bar's start: everything that can be done to
 * the window, by name, for the keyboard and for anyone who would rather not drag. "Move" and
 * "Size" hand the arrow keys to the window (DeskFrame).
 */
import { useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { DeskAction, DeskTask, DeskWindow } from '@/lib/desktop/window-types';
import { lookRoot, useLook } from '../look-context';
import { TaskRename } from './TaskRename';

export type KeyMode = 'move' | 'size';

interface WindowMenuProps {
  win: DeskWindow;
  name: string;
  dispatch: (action: DeskAction) => void;
  onKeyMode: (mode: KeyMode) => void;
  /** The desktop's tasks where the look groups by them; null where it does not, and the rows are left out. */
  tasks: readonly DeskTask[] | null;
  children: ReactNode;
}

const ROW: string = 'desk-menu-item';

export function WindowMenu({ win, name, dispatch, onKeyMode, tasks, children }: WindowMenuProps): JSX.Element {
  const { id } = win;
  const look: ReturnType<typeof useLook> = useLook();
  const [renaming, setRenaming] = useState<boolean>(false);
  const mine: DeskTask | undefined = tasks?.find((t: DeskTask): boolean => t.id === win.task);
  // "Move" and "Size" send the focus to the title bar; every other row gives it back to this button.
  const toBar: MutableRefObject<boolean> = useRef<boolean>(false);
  const keys = (mode: KeyMode): void => { toBar.current = true; onKeyMode(mode); };
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-desk-menu className="desk-ctl" aria-label={`${name} window menu`} title="Window menu">{children}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent {...lookRoot(look)} align="start" className="desk desk-menu desk-window-menu min-w-[220px]" onCloseAutoFocus={(event: Event): void => { if (toBar.current) event.preventDefault(); toBar.current = false; }}>
        <DropdownMenuItem className={ROW} onSelect={(): void => keys('move')}>Move with the arrow keys</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => keys('size')}>Size with the arrow keys</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'snap', id, side: 'left' })}>{win.mode === 'left' ? 'Leave the left half' : 'Fill the left half'}</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'snap', id, side: 'right' })}>{win.mode === 'right' ? 'Leave the right half' : 'Fill the right half'}</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'toggle-maximise', id })}>{win.mode === 'maximised' ? 'Restore' : 'Maximise'}</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'minimise', id })}>Minimise</DropdownMenuItem>
        {tasks !== null && (
          <>
            <DropdownMenuSeparator />
            {tasks.filter((t: DeskTask): boolean => t.id !== win.task).map((t: DeskTask): JSX.Element => (
              <DropdownMenuItem key={t.id} className={ROW} onSelect={(): void => dispatch({ kind: 'task', id, to: t.id })}>Put in “{t.name}”</DropdownMenuItem>
            ))}
            <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'task', id, to: 'new' })} data-testid="desk-window-new-task">Put in a new task</DropdownMenuItem>
            {mine !== undefined && <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'task', id, to: null })}>Take out of “{mine.name}”</DropdownMenuItem>}
            {mine !== undefined && <DropdownMenuItem className={ROW} onSelect={(): void => setRenaming(true)} data-testid="desk-window-rename-task">Rename “{mine.name}”…</DropdownMenuItem>}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'close', id })}>Close</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {renaming && mine !== undefined && <TaskRename task={mine} dispatch={dispatch} onDone={(): void => setRenaming(false)} />}
    </>
  );
}

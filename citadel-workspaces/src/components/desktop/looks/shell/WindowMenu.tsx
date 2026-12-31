/**
 * A window's own menu: everything that can be done to the window, by name, for the keyboard and for
 * anyone who would rather not drag. It is under the icon at the title bar's start, and under the
 * pointer on a right click or a long press of the title bar: one list (lib/desktop/desk-actions.ts),
 * two ways to it. "Move" and "Size" hand the arrow keys to the window (DeskFrame).
 */
import { useRef, useState, type MutableRefObject, type ReactElement, type ReactNode } from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { windowRows, type KeyMode, type MenuRow, type WindowDo } from '@/lib/desktop/desk-actions';
import type { DeskAction, DeskTask, DeskWindow } from '@/lib/desktop/window-types';
import { useHeldMenu, type HeldMenu } from '../../use-held-menu';
import { lookRoot, useLook } from '../look-context';
import { AT_POINTER, MenuRows, UNDER_BUTTON } from './MenuRows';
import { TaskRename } from './TaskRename';

interface WindowMenuProps {
  win: DeskWindow;
  name: string;
  dispatch: (action: DeskAction) => void;
  onKeyMode: (mode: KeyMode) => void;
  /** The desktop's tasks where the look groups by them; null where it does not, and the rows are left out. */
  tasks: readonly DeskTask[] | null;
  /** A menu at the pointer was asked for: the title bar is not being held. */
  onAsked: () => void;
  /** The icon the button shows. */
  icon: ReactNode;
  /** The title bar, with the button it is handed first in it. */
  children: (button: ReactNode) => ReactElement;
}

const MENU: string = 'desk desk-menu desk-window-menu min-w-[220px]';

export function WindowMenu({ win, name, dispatch, onKeyMode, tasks, onAsked, icon, children }: WindowMenuProps): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  const held: HeldMenu = useHeldMenu();
  const [renaming, setRenaming] = useState<boolean>(false);
  const mine: DeskTask | undefined = tasks?.find((t: DeskTask): boolean => t.id === win.task);
  // "Move" and "Size" send the focus to the title bar; every other row gives it back to where it was.
  const toBar: MutableRefObject<boolean> = useRef<boolean>(false);
  const rows: readonly MenuRow<WindowDo>[] = windowRows(win, tasks);
  const run = (what: WindowDo): void => {
    if (what.kind === 'desk') dispatch(what.action);
    else if (what.kind === 'name-task') setRenaming(true);
    else { toBar.current = true; onKeyMode(what.mode); }
  };
  const closed = (event: Event): void => { if (toBar.current) event.preventDefault(); toBar.current = false; };
  const button: ReactNode = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-desk-menu className="desk-ctl" aria-label={`${name} window menu`} title="Window menu">{icon}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent {...lookRoot(look)} align="start" className={MENU} onCloseAutoFocus={closed}>
        <MenuRows rows={rows} kit={UNDER_BUTTON} prefix="desk-window" flat={false} onDo={run} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      <ContextMenu onOpenChange={(open: boolean): void => { if (open) onAsked(); }}>
        <ContextMenuTrigger asChild {...held}>{children(button)}</ContextMenuTrigger>
        <ContextMenuContent {...lookRoot(look)} className={MENU} onCloseAutoFocus={closed}>
          <MenuRows rows={rows} kit={AT_POINTER} prefix="desk-window" flat={false} onDo={run} />
        </ContextMenuContent>
      </ContextMenu>
      {renaming && mine !== undefined && <TaskRename task={mine} dispatch={dispatch} onDone={(): void => setRenaming(false)} />}
    </>
  );
}

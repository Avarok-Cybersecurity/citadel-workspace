/**
 * A window's own menu, under its icon at the title bar's start: everything that can be done to
 * the window, by name, for the keyboard and for anyone who would rather not drag. "Move" and
 * "Size" hand the arrow keys to the window (DeskFrame).
 */
import { useRef, type MutableRefObject, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { DeskAction, DeskWindow } from '@/lib/desktop/window-types';

export type KeyMode = 'move' | 'size';

interface WindowMenuProps {
  win: DeskWindow;
  name: string;
  dispatch: (action: DeskAction) => void;
  onKeyMode: (mode: KeyMode) => void;
  children: ReactNode;
}

const ROW: string = 'min-h-[44px]';

export function WindowMenu({ win, name, dispatch, onKeyMode, children }: WindowMenuProps): JSX.Element {
  const { id } = win;
  // "Move" and "Size" send the focus to the title bar; every other row gives it back to this button.
  const toBar: MutableRefObject<boolean> = useRef<boolean>(false);
  const keys = (mode: KeyMode): void => { toBar.current = true; onKeyMode(mode); };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-desk-menu className="desk-ctl" aria-label={`${name} window menu`} title="Window menu">{children}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[220px]" onCloseAutoFocus={(event: Event): void => { if (toBar.current) event.preventDefault(); toBar.current = false; }}>
        <DropdownMenuItem className={ROW} onSelect={(): void => keys('move')}>Move with the arrow keys</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => keys('size')}>Size with the arrow keys</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'snap', id, side: 'left' })}>{win.mode === 'left' ? 'Leave the left half' : 'Fill the left half'}</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'snap', id, side: 'right' })}>{win.mode === 'right' ? 'Leave the right half' : 'Fill the right half'}</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'toggle-maximise', id })}>{win.mode === 'maximised' ? 'Restore' : 'Maximise'}</DropdownMenuItem>
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'minimise', id })}>Minimise</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={ROW} onSelect={(): void => dispatch({ kind: 'close', id })}>Close</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

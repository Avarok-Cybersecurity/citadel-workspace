/**
 * Several windows behind one box: the windows of one app standing together, or the ones the bar
 * had no room for ("+n"). The box opens a menu that lists them by name with how each stands;
 * choosing one brings it forward. A menu in the full sense: arrows walk it, Escape closes it.
 */
import type { ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { STANDING_WORDS, type BarWindow, type Standing } from '@/lib/desktop/bars/bar-state';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { lookRoot, useLook } from '../../looks/look-context';
import { useSaid, type Said } from './use-said';
import { slideMark } from './use-slides';

export interface WindowListProps {
  windows: readonly BarWindow[];
  entryOf: (id: number) => DeskEntry;
  /** What the box says it is, and what it shows. */
  words: string;
  tip: string;
  standing: Standing;
  named: boolean;
  off: boolean;
  testid: string;
  onPress: (id: number) => void;
  children: ReactNode;
}

export function WindowList({ windows, entryOf, words, tip, standing, named, off, testid, onPress, children }: WindowListProps): JSX.Element {
  const look: ReturnType<typeof useLook> = useLook();
  const said: Said = useSaid();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="sb-win" {...said} data-many="true" {...slideMark('window', windows.map((w: BarWindow): number => w.id))} data-standing={standing} data-named={named} disabled={off} aria-label={words} data-testid={testid}>
          {children}
          {standing === 'asking' && <i className="sb-dot" aria-hidden="true"><b /></i>}
          <i className="sb-light" aria-hidden="true">{windows.slice(0, 5).map((w: BarWindow): JSX.Element => <s key={w.id} data-standing={w.standing} />)}</i>
          <span className="sb-tip" aria-hidden="true">{tip}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent {...lookRoot(look)} side="top" align="start" sideOffset={10} className="desk desk-menu sb-list" data-testid="desk-task-list">
        {windows.map((w: BarWindow): JSX.Element => (
          <DropdownMenuItem key={w.id} className="desk-menu-item" onSelect={(): void => onPress(w.id)} data-testid={`desk-task-item-${w.id}`}>
            <DeskGlyph entry={entryOf(w.id)} size={24} />
            <span className="flex min-w-0 flex-col"><span className="truncate font-semibold">{w.name}</span><span className="truncate text-[11.5px] opacity-80">{STANDING_WORDS[w.standing]}</span></span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The desktop's bar on a phone: over the icons the notch across the top, and in a window one row
 * with the way back, what it is, its menus and the way to close it. While the desktop is shared a
 * light moves along the row's lower edge, as it does inside the notch.
 */
import { useState, type RefObject } from 'react';
import { ChevronLeft, MoreHorizontal, X } from 'lucide-react';
import { foldedChip, type BarMenu, type BarRow } from '@/lib/desktop/bar/bar-menus';
import { barRoom, type BarRoom } from '@/lib/desktop/people/bar-room';
import type { DeskWindow } from '@/lib/desktop/window-types';
import { DeskGlyph } from '../../../DeskGlyph';
import type { DeskEntry } from '../../../desk-entries';
import { WindowFaces } from '../../../people/WindowFaces';
import { currentIn } from '../../../strip-shell';
import type { DeskChromeProps } from '../../desk-look';
import { MenuSheet } from './MenuSheet';
import { Notch } from './Notch';
import { aboveOf, barOf, type Bar } from './use-bar';
import { useNotch, type NotchHand } from './use-notch';
import './bar.css';

const BUTTON: string = 'desk-phone-do';

export function PhoneBar({ over, onHome, ...shell }: DeskChromeProps & { over: RefObject<HTMLElement>; onHome: () => void }): JSX.Element {
  const { area, org, strip, onPlace, onDesk, dispatch, peopleIn, entryOf, bar: { screen, sharing } } = shell;
  const [sheet, setSheet] = useState<boolean>(false);
  const find = (): void => onPlace('all-apps');
  const notch: NotchHand = useNotch({ screen, grows: false, onFind: find });
  const bar: Bar = barOf(shell, { ...org, open: false }, false);
  const front: DeskWindow | null = bar.front;
  const ground: JSX.Element = <Notch hand={notch} name={currentIn(strip)?.name ?? ''} above={aboveOf(shell)} sharing={sharing} screen={screen} widthPx={(area?.w ?? 0) - 32} phone onFind={find} onDesk={onDesk} />;
  if (front === null) return ground;
  const entry: DeskEntry = entryOf(front);
  // Of the desktop's own rows only the way out of full screen is a phone's: it shows one window at a time.
  const leave: readonly BarRow[] = screen?.on === true ? bar.window.rows.filter((r: BarRow): boolean => r.kind === 'item' && r.id === 'screen') : [];
  const whole: BarMenu = foldedChip(bar.chip, bar.menus, []);
  const menu: BarMenu = leave.length === 0 ? whole : { ...whole, rows: [...whole.rows, { kind: 'line' }, ...leave] };
  return (
    <header className="desk-phone-bar" data-shared={sharing?.mode === 'read'} data-testid="desk-phone-bar">
      {notch.view === 'hint' && <div className="absolute inset-x-0 top-0 z-[6]">{ground}</div>}
      <button type="button" className={BUTTON} onClick={onHome} aria-label="Show the desktop" title="Show the desktop"><ChevronLeft aria-hidden className="h-[22px] w-[22px]" /></button>
      <DeskGlyph entry={entry} size={20} />
      <h2 className="desk-title min-w-0 flex-1 truncate px-[8px] text-[15px]">{entry.name}</h2>
      {area !== null && <WindowFaces key={front.id} store={peopleIn(front, strip.current)} room={(n: number): BarRoom => barRoom({ widthPx: area.w, tools: false, people: n })} active over={over} />}
      <button type="button" className={BUTTON} onClick={(): void => setSheet(true)} aria-haspopup="dialog" aria-expanded={sheet} aria-label={`${entry.name} menus`} title="Menus" data-testid="desk-phone-menus"><MoreHorizontal aria-hidden className="h-[20px] w-[20px]" /></button>
      <button type="button" className={BUTTON} onClick={(): void => dispatch({ kind: 'close', id: front.id })} aria-label={`Close ${entry.name}`} title="Close"><X aria-hidden className="h-[20px] w-[20px]" /></button>
      <MenuSheet open={sheet} onOpenChange={setSheet} entry={entry} menu={menu} onDo={bar.run} />
    </header>
  );
}

/**
 * The desktop's one bar, in every look: the chip of what is in front and its menus, the notch, and
 * the desktop's own Window menu. A window that fills the desktop has no title bar of its own: its
 * name is the chip, and its people and its buttons stand at the end of this row. How it is shared
 * out is lib/desktop/bar/bar-room.ts's.
 */
import { useMemo, useReducer, useRef, type DispatchWithoutAction, type ReactNode, type RefObject } from 'react';
import { Monitor } from '@/components/desktop/desktop-icons';
import { foldedChip, foldedRows, type BarMenu } from '@/lib/desktop/bar/bar-menus';
import { fitMenus, notchGrows, notchWidth, rowFaces, sideRoom, windowFolds, type BarShape, type MenusFit } from '@/lib/desktop/bar/bar-room';
import { mostFaces } from '@/lib/desktop/people/bar-room';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../../desk-entries';
import { DeskGlyph } from '../../../DeskGlyph';
import { WindowFaces } from '../../../people/WindowFaces';
import { currentIn } from '../../../strip-shell';
import type { DeskChromeProps } from '../../desk-look';
import { useLook } from '../../look-context';
import { DeskSearch } from '../DeskSearch';
import { WindowControls } from '../WindowControls';
import { BarTitles, type BarTitle } from './BarTitles';
import { textMeasure, type MeasureText } from './measure-text';
import { Notch } from './Notch';
import { aboveOf, barOf, type Bar } from './use-bar';
import { useNotch, type NotchHand } from './use-notch';
import './bar.css';

/** What stands round a title's text, and round the chip's: padding, plate, gaps, and the arrow of one that folds. */
const TITLE: number = 19;
const CHIP: number = 41;
const ARROW: number = 20;
/** The chip's name, in letters: what it is never cut under, and never longer than. */
const LETTERS: { readonly least: number; readonly most: number } = { least: 12 * 8, most: 30 * 8 };
const PLATE: number = 18;

interface DeskBarProps extends DeskChromeProps {
  /** The ground was pressed last: the bar is the desktop's. */
  atDesk: boolean;
  /** What a list that folds down from the bar is drawn over. */
  over: RefObject<HTMLElement>;
}

export function DeskBar({ atDesk, over, ...shell }: DeskBarProps): JSX.Element {
  const { area, org, strip, entries, clock, onOpen, onDesk, onPlace, dispatch, peopleIn, entryOf, bar: { screen, sharing } } = shell;
  const root: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  const [, again]: [unknown, DispatchWithoutAction] = useReducer((n: number): number => n + 1, 0);
  const measure: MeasureText = useMemo((): MeasureText => textMeasure(getComputedStyle(document.body).fontFamily), []);
  const bar: Bar = barOf(shell, org, atDesk);
  const { front } = bar;
  const merged: DeskWindow | null = front?.mode === 'maximised' ? front : null;
  const capsules: boolean = useLook().spec.shell === 'altitude';
  const shape: BarShape = { deskW: area?.w ?? 0, merged: merged !== null, capsules };
  const name: string = currentIn(strip)?.name ?? '';
  const find = (): void => {
    const field: HTMLElement | null = root.current?.closest('.desk')?.querySelector<HTMLElement>('[data-testid="desk-search-field"]') ?? null;
    if (field === null) onPlace('all-apps'); else field.focus();
  };
  const notch: NotchHand = useNotch({ screen, grows: notchGrows(shape), onFind: find });

  const entry: DeskEntry | null = front === null ? null : entryOf(front);
  const text: string = merged !== null && entry !== null ? entry.name : bar.chip.label;
  const wide = (label: string, weight: number): number => measure(label, weight);
  const within: readonly BarMenu[] = windowFolds(shape) ? [bar.window] : [];
  const fit: MenusFit = fitMenus({
    room: sideRoom(shape), chip: CHIP + Math.min(LETTERS.most, wide(text, 700)) + (within.length > 0 ? ARROW : 0), chipLeast: CHIP + LETTERS.least,
    titles: bar.menus.map((m: BarMenu): number => TITLE + wide(m.label, 550)), more: TITLE + ARROW + wide('More', 550),
  });
  const folded: readonly BarMenu[] = fit.folded ? bar.menus : [];
  const chip: BarTitle = {
    menu: folded.length === 0 && within.length === 0 ? bar.chip : foldedChip(bar.chip, folded, within), kind: 'chip', text, widest: fit.chip, folds: folded.length > 0 || within.length > 0,
    plate: entry === null ? <span aria-hidden="true" className="desk-bar-plate"><Monitor className="h-[12px] w-[12px]" /></span> : <DeskGlyph entry={entry} size={PLATE} />,
  };
  const plain = (menu: BarMenu): BarTitle => ({ menu, kind: 'menu', text: menu.label, plate: null, widest: null, folds: false });
  const rest: readonly BarMenu[] = fit.folded ? [] : bar.menus.slice(fit.shown);
  const left: readonly BarTitle[] = [chip, ...(fit.folded ? [] : bar.menus.slice(0, fit.shown).map(plain)), ...(rest.length === 0 ? [] : [{ ...plain({ id: 'more', label: 'More', rows: foldedRows(rest) }), kind: 'more' as const, folds: true }])];
  const extras: ReactNode = capsules && merged === null ? (
    <>
      <DeskSearch entries={entries} onOpen={(found: DeskEntry): void => { org.set(false); onOpen(found); }} side="bottom" />
      <time className="desk-bar-clock" aria-label={`The time is ${clock}`}>{clock}</time>
    </>
  ) : merged !== null && entry !== null ? (
    <>
      <WindowFaces key={merged.id} store={peopleIn(merged, strip.current)} room={mostFaces(rowFaces(shape.deskW))} active over={over} />
      <span className="desk-bar-controls"><WindowControls win={merged} name={entry.name} dispatch={dispatch} /></span>
    </>
  ) : null;
  return (
    <header ref={root} className="desk-bar" data-capsules={capsules} data-merged={merged !== null} data-shared={sharing?.mode === 'read'} data-testid="desk-bar"
      onDoubleClick={(event): void => { if (merged !== null && !(event.target as Element).closest('button, input, .desk-notch')) dispatch({ kind: 'toggle-maximise', id: merged.id }); }}>
      <BarTitles left={left} right={within.length > 0 ? [] : [plain(bar.window)]} onDo={bar.run} onOpened={again} />
      <div className="desk-bar-side" data-side="extras">{extras}</div>
      <Notch hand={notch} name={name} above={aboveOf(shell)} sharing={sharing} screen={screen} widthPx={notchWidth(shape, notch.view)} phone={false} onFind={find} onDesk={(id: string): void => { org.set(false); onDesk(id); }} />
    </header>
  );
}

/**
 * A look: everything about a desktop that is appearance and arrangement. The window manager
 * (lib/desktop) knows windows, their order, their tasks and which has the keyboard; the desktop
 * (Desktop.tsx) knows what can be opened and what each window shows. Neither knows a border, a
 * corner, a shadow, a title bar, a taskbar or a menu.
 *
 * A look is three things, and can reach nothing else:
 *  - its description (`spec`, lib/desktop/looks/look-spec.ts): tokens, frame, title bar, icon
 *    plate, glyph set, controls, motion, backdrop and which shell it uses. Data, complete or it
 *    does not compile; a theme package may change only this.
 *  - its chrome: what is drawn behind the windows (`Backdrop`). The bar over them, with the
 *    menus and the notch, is the shared shell's (looks/shell/bar); the bar at the foot is the
 *    person's own choice (bars/start-bar.ts). Both are dressed by the look's stylesheet, through tokens.
 *  - its stylesheet, every rule under `.desk[data-look='<id>']`, drawing the parts the shared
 *    shell (looks/shell) and window contents are built from: `desk-window`, `desk-titlebar`,
 *    `desk-ctl`, `desk-icon`, `desk-glyph`, `desk-mark` (`data-tint` 0-5), `desk-file`,
 *    `desk-brand`, `desk-menu`, `desk-switcher`, `desk-ground`. Colours are the workspace's. The icons on
 *    the ground, what is chosen among them and the backgrounds are the shared shell's (shell/ground.css).
 *
 * The windows themselves, the phone's desk and the menus are the shared shell's, so choosing
 * another look restyles the windows that are open without taking them down.
 */
import type { ComponentType, ReactNode } from 'react';
import type { LookSpec } from '@/lib/desktop/looks/look-spec';
import type { WindowAt } from '@/lib/desktop/desks';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { Area, DeskAction, DeskState, DeskWindow, WindowApp } from '@/lib/desktop/window-types';
import type { DeskPlace } from '@/lib/desktop/desk-actions';
import type { PeopleStore } from '@/lib/desktop/people/window-people';
import type { DeskEntry, RecentTile } from '../desk-entries';
import type { OrgSwitch, StripShell } from '../strip-shell';
import type { NoticeBoard } from '../use-notice';
import type { BarShell } from './shell/bar/bar-shell';
import type { WindowHand } from './shell/use-window-hand';
import type { LauncherProps } from '../Launcher';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import type { SuspendedShell } from '../use-app-windows';
import type { SaveHome } from './shell/SaveSheet';
import type { ChosenBar } from '../bars/use-start-bar';

export interface DeskShellProps {
  readonly state: DeskState;
  /** The room windows have; null until the shell has measured it. */
  readonly area: Area | null;
  readonly onArea: (area: Area) => void;
  readonly dispatch: (action: DeskAction) => void;
  /** `desk`: the desktop it is on; this one when absent. */
  readonly entryOf: (win: DeskWindow, desk?: string) => DeskEntry;
  /** The entry for an app wherever it is named, open here or not. */
  readonly entryFor: (app: WindowApp) => DeskEntry;
  /** Everything that can be opened here, the desktop's own first. */
  readonly entries: readonly DeskEntry[];
  readonly recents: readonly RecentTile[];
  readonly onOpen: (entry: DeskEntry) => void;
  readonly onPlace: (place: DeskPlace) => void;
  /** The launcher's contents, for a shell that shows them as its ground. */
  readonly launcher: LauncherProps;
  readonly personName: string;
  /** The workspace's mark (DeskMark.tsx). */
  readonly mark: ReactNode;
  /** The wall clock to the minute, ms: what shows it writes it in the reader's own format. */
  readonly now: number;
  readonly content: (win: DeskWindow, desk: string) => ReactNode;
  /** Who else is in a window, for as long as it is open. */
  readonly peopleIn: (win: DeskWindow, desk: string) => PeopleStore;
  /** The desktops side by side; `state` and the rest are the current one's. */
  readonly strip: StripShell;
  readonly notice: NoticeBoard;
  /** The organisation, drawn over the desktops while it is open. */
  readonly organisation: (props: OrganisationProps) => ReactNode;
  /** Where this desktop is, outermost first: the workspace down to this space. */
  readonly path: readonly MapStep[];
  /** Another space's desktop, from the map or the path. */
  readonly onDesk: (nodeId: string) => void;
  /** What is in a window, as it shares it with the desktop: its menus, and the file it asks a name for. */
  readonly windowIn: (win: DeskWindow, desk: string) => AppWindow;
  /** Where a new file of a window on this desktop goes. */
  readonly saveHome: (desk: string) => SaveHome | null;
  readonly suspended: SuspendedShell;
  /** What its bar needs besides (shell/bar/bar-shell.ts). */
  readonly bar: BarShell;
  /** The start bar this person chose, and that bar once it has arrived (bars/use-start-bar.ts). */
  readonly startBar: Pick<ChosenBar, 'bar' | 'chosen'>;
}

export interface OrganisationProps {
  readonly area: Area;
  readonly hand: WindowHand | null;
  /** The window a place is being chosen for by key. */
  readonly parked: WindowAt | null;
  readonly onClose: () => void;
  readonly phone: boolean;
}

/** What a look's chrome is handed: the shell's props, and the way to the organisation. */
export interface DeskChromeProps extends DeskShellProps { readonly org: OrgSwitch }

export interface DeskLook {
  readonly spec: LookSpec;
  readonly Backdrop: ComponentType | null;
}

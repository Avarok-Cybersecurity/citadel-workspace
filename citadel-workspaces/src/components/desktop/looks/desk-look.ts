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
 *  - its chrome: what stands around the windows from md up (`Above`, `Below`), what is drawn
 *    under them (`Backdrop`) and, for a look with a map, what lies one zoom out (`Beyond`). All
 *    get the same props and keep no state of the desktop.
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
import type { MapLevel, MapStep } from '@/lib/desktop/desk-map';
import type { Area, DeskAction, DeskState, DeskWindow, WindowApp } from '@/lib/desktop/window-types';
import type { DeskPlace } from '@/lib/desktop/desk-actions';
import type { DeskEntry, RecentTile } from '../desk-entries';
import type { GroundModel } from '../ground-model';
import type { LauncherProps } from '../Launcher';

export interface DeskShellProps {
  readonly state: DeskState;
  /** The room windows have; null until the shell has measured it. */
  readonly area: Area | null;
  readonly onArea: (area: Area) => void;
  readonly dispatch: (action: DeskAction) => void;
  readonly entryOf: (win: DeskWindow) => DeskEntry;
  /** The entry for an app wherever it is named, open here or not. */
  readonly entryFor: (app: WindowApp) => DeskEntry;
  /** Everything that can be opened here, the desktop's own first. */
  readonly entries: readonly DeskEntry[];
  /** What stands on the ground, and what is behind it. */
  readonly ground: GroundModel;
  readonly recents: readonly RecentTile[];
  readonly onOpen: (entry: DeskEntry) => void;
  readonly onPlace: (place: DeskPlace) => void;
  /** The launcher's contents, for a shell that shows them as its ground. */
  readonly launcher: LauncherProps;
  readonly personName: string;
  /** The workspace's mark (DeskMark.tsx). */
  readonly mark: ReactNode;
  /** The time of day, as text. */
  readonly clock: string;
  /** The switches that stand beside the clock (desk-ports.ts). */
  readonly tools: ReactNode;
  readonly content: (win: DeskWindow) => ReactNode;
  /** From this desktop outward: its space, that space's parent, up to the workspace. Empty for a look with no map. */
  readonly levels: readonly MapLevel[];
  /** Where this desktop is, outermost first: the workspace down to this space. */
  readonly path: readonly MapStep[];
  /** Another space's desktop, from the map or the path. */
  readonly onDesk: (nodeId: string) => void;
}

/** What a look's chrome is handed: the shell's props, and how far out the view is (0 is the desk itself). */
export interface DeskChromeProps extends DeskShellProps {
  readonly depth: number;
  readonly onDepth: (depth: number) => void;
}

export interface DeskLook {
  readonly spec: LookSpec;
  readonly Above: ComponentType<DeskChromeProps> | null;
  readonly Below: ComponentType<DeskChromeProps> | null;
  readonly Backdrop: ComponentType | null;
  readonly Beyond: ComponentType<DeskChromeProps> | null;
}

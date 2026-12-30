/**
 * A look: everything about a desktop that is appearance and arrangement. The window manager
 * (lib/desktop) knows windows, their order and which has the keyboard; the desktop
 * (Desktop.tsx) knows what can be opened and what each window shows. Neither knows a border, a
 * corner, a shadow, a title bar, a taskbar or a menu: those are a look's, in its own folder.
 *
 * A look is two shells and one stylesheet:
 *  - `Wide` and `Narrow` draw the windows, however this look frames and arranges them, and
 *    whatever stands around them (the classic look: icons, a taskbar, a Start menu; another look
 *    need have none of these), from the same props. They report the room windows have (`onArea`)
 *    and what the person did (`dispatch`, `onOpen`, `onPlace`); they keep no state of the desktop.
 *  - the stylesheet sets the look's tokens on its root (`.desk[data-look='<id>']`) and draws the
 *    parts that window contents are built from, which are named here so that contents never
 *    carry a look of their own: `desk-icon` (a tile), `desk-icon-label`, `desk-glyph`,
 *    `desk-mark` with `data-tint` 0-5 (an app's initials), `desk-file`, `desk-brand`.
 *
 * Adding a look is adding a folder beside `classic/` and naming it in looks/index.ts. There is
 * no picker yet: one look is in use.
 */
import type { ComponentType, ReactNode } from 'react';
import type { Area, DeskAction, DeskState, DeskWindow } from '@/lib/desktop/window-types';
import type { DeskEntry, RecentTile } from '../desk-entries';
import type { LauncherProps } from '../Launcher';

/** The places a shell may offer besides apps; what each does is the desktop's. */
export type DeskPlace = 'files' | 'network' | 'store' | 'all-apps' | 'close-desktop';

export interface DeskShellProps {
  readonly state: DeskState;
  /** The room windows have; null until the shell has measured it. */
  readonly area: Area | null;
  readonly onArea: (area: Area) => void;
  readonly dispatch: (action: DeskAction) => void;
  readonly entryOf: (win: DeskWindow) => DeskEntry;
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
  /** The time of day, as text. */
  readonly clock: string;
  readonly content: (win: DeskWindow) => ReactNode;
}

export interface DeskLook {
  readonly id: string;
  /** From md up. */
  readonly Wide: ComponentType<DeskShellProps>;
  /** A phone. */
  readonly Narrow: ComponentType<DeskShellProps>;
}

/**
 * The ground of a desktop, as its parts share it: what stands on it and where, what is chosen, what
 * can be done, and the one way to do it (`run`). use-desk-ground.ts builds it; the surfaces draw it
 * (looks/shell/DeskGround.tsx, from md up and on a phone alike) and turn what a person did into it.
 */
import type { DeskThing, GroundDo, MenuRow } from '@/lib/desktop/desk-actions';
import type { FolderItem } from '@/lib/desktop/desk-files';
import type { Chosen } from '@/lib/desktop/icon-choice';
import type { Grid, Layout } from '@/lib/desktop/icon-grid';
import type { Cell, DeskBackground, IconPlace } from '@/lib/desktop/window-types';
import type { DeskEntry } from './desk-entries';

/** One icon: something to open, or a file or folder of the desktop's own. */
export interface GroundItem extends DeskThing {
  readonly entry: DeskEntry | null;
  readonly file: FolderItem | null;
}

export interface GroundModel {
  readonly items: readonly GroundItem[];
  readonly grid: Grid;
  readonly layout: Layout;
  /** Moves icons; the ones nobody had placed are kept where they stand. */
  readonly place: (moved: readonly IconPlace[]) => void;
  readonly chosen: Chosen;
  readonly choose: (chosen: Chosen) => void;
  /** What can be done with what is chosen; empty with nothing chosen. */
  readonly iconRows: readonly MenuRow<GroundDo>[];
  readonly groundRows: readonly MenuRow<GroundDo>[];
  /** Does it. `at` is the place it was asked for at, where a new thing goes; null puts it wherever is free. */
  readonly run: (what: GroundDo, at: Cell | null) => void;
  /** The icon whose name is being written. */
  readonly naming: string | null;
  /** The name written, or null to leave it as it is. */
  readonly named: (to: string | null) => void;
  readonly background: DeskBackground | null;
  /** The person's own picture, as an address on this page, once it is read. */
  readonly picture: string | null;
}

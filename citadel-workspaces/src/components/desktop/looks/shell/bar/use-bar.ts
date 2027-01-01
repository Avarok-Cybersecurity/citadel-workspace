/**
 * The bar of the desktop on screen, worked out: which window it is the bar of, its menus, and the
 * one way to carry out what a menu says. The bar, its folded menus and the phone's sheet all use
 * this, so a row does the same wherever it is drawn.
 */
import { appMenu, deskMenus, windowMenu, type BarDo, type BarMenu } from '@/lib/desktop/bar/bar-menus';
import { frontWindow } from '@/lib/desktop/window-reducer';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DeskShellProps } from '../../desk-look';
import { currentIn, type OrgSwitch } from '../../../strip-shell';
import type { GroundHand } from './bar-shell';

export interface Bar {
  /** The window the bar belongs to; null when it is the desktop's. */
  readonly front: DeskWindow | null;
  readonly chip: BarMenu;
  /** Beside the chip, in order. */
  readonly menus: readonly BarMenu[];
  readonly window: BarMenu;
  readonly run: (what: BarDo) => void;
}

/** The spaces over this desktop, outermost first. A private one stands in the space it was made in. */
export const aboveOf = ({ path, strip }: DeskShellProps): readonly MapStep[] => (currentIn(strip)?.place === null ? path : path.slice(0, -1));

/** `atDesk`: the ground was pressed last, so the bar is the desktop's though a window is open. */
export function barOf(shell: DeskShellProps, org: OrgSwitch, atDesk: boolean): Bar {
  const { state, dispatch, entryOf, entryFor, bar, onPlace, onDesk } = shell;
  const front: DeskWindow | null = atDesk || org.open ? null : frontWindow(state.windows);
  const own: AppWindow | null = front === null ? null : shell.windowIn(front, shell.strip.current);
  const ground: GroundHand | null = bar.ground();
  const desk: readonly BarMenu[] = deskMenus({ ground: ground?.rows ?? null, looks: bar.looks, look: bar.look, above: aboveOf(shell), share: bar.sharing?.mode ?? null });
  const run = (what: BarDo): void => {
    switch (what.kind) {
      case 'desk': dispatch(what.action); return;
      case 'ground': ground?.run(what.what); return;
      case 'all-apps': case 'files': case 'store': case 'background': onPlace(what.kind); return;
      case 'map': org.set(true); return;
      case 'screen': if (bar.screen?.on === true) bar.screen.leave(); else bar.screen?.enter(); return;
      case 'to-desktop': state.windows.filter((w: DeskWindow): boolean => !w.minimised).forEach((w: DeskWindow): void => dispatch({ kind: 'minimise', id: w.id })); return;
      case 'look': bar.onLook(what.id); return;
      case 'go': org.set(false); onDesk(what.nodeId); return;
      case 'share': bar.sharing?.set(what.as); return;
      case 'app-page': bar.onAppPage(what.appId); return;
      case 'app': if (own !== null) own.choose(what); return;
      case 'close-all': what.ids.forEach((id: number): void => dispatch({ kind: 'close', id })); return;
    }
  };
  return {
    front, run,
    chip: front === null ? desk[0] : appMenu(front, entryFor(front.app.kind === 'app' ? { kind: 'app', appId: front.app.appId } : front.app).name, state.windows),
    menus: own === null ? desk.slice(1) : own.menus,
    window: windowMenu({ windows: state.windows.map((win: DeskWindow) => ({ win, name: entryOf(win).name })), front, screen: bar.screen }),
  };
}

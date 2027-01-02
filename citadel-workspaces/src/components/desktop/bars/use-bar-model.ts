/**
 * The model a start bar is handed, gathered from the desktop as it is now: its windows (and which
 * of them wait for the person), its desktops, what is suspended, the call and the VPN through
 * the desktop's ports, and the minute. The rules are lib/desktop/bars; this only collects.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { useMediaQuery } from '@/hooks/use-media-query';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import { barModel, type BarModel } from '@/lib/desktop/bars/bar-model';
import type { BarSpec } from '@/lib/desktop/bars/bar-spec';
import type { WindowIn } from '@/lib/desktop/bars/bar-state';
import { withoutFile } from '@/lib/desktop/desk-cards';
import { seenByOthers } from '@/lib/desktop/seen-by-others';
import { mostBoxes } from '@/lib/desktop/suspended/suspended';
import { frontWindow } from '@/lib/desktop/window-reducer';
import { appKey, type DeskWindow } from '@/lib/desktop/window-types';
import { useDeskPorts, type CallPort, type VpnPort } from '../desk-ports';
import type { DeskChromeProps } from '../looks/desk-look';
import { useLook } from '../looks/look-context';
import type { BarHands } from './start-bar';

/** The windows that wait for the person (a name for a new file), as one string so it is the same value while nothing changed. */
function useAsking(windows: readonly DeskWindow[], windowIn: (win: DeskWindow) => AppWindow): string {
  const subscribe: (told: () => void) => () => void = useCallback((told: () => void): (() => void) => {
    const stops: (() => void)[] = windows.map((win: DeskWindow): (() => void) => windowIn(win).subscribe(told));
    return (): void => stops.forEach((stop: () => void): void => stop());
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the windows by id: a window that only moved is the same one
  }, [windows.map((w: DeskWindow): number => w.id).join(',')]);
  return useSyncExternalStore(subscribe, (): string => windows.filter((win: DeskWindow): boolean => windowIn(win).snapshot().asking !== null).map((w: DeskWindow): number => w.id).join(','));
}

export function useBarModel(shell: DeskChromeProps, spec: BarSpec, phone: boolean): { readonly model: BarModel; readonly hands: BarHands } {
  const { state, strip, area, entryOf, entryFor, windowIn, suspended, org, now } = shell;
  const ports: ReturnType<typeof useDeskPorts> = useDeskPorts();
  const call: CallPort | null = ports.useCall();
  const vpn: VpnPort | null = ports.useVpn();
  const seen: boolean = seenByOthers(ports.useSeeing());
  const fingers: boolean = useMediaQuery('(pointer: coarse)');
  const startWord: boolean = useLook().spec.start === 'word';
  const current: string = strip.current;
  const asking: string = useAsking(state.windows, (win: DeskWindow): AppWindow => windowIn(win, current));
  const waits: ReadonlySet<string> = new Set(asking.split(','));
  // Not kept between renders: a window's name is what it shows now (a note's first words), and the rules are cheap.
  const windows: WindowIn[] = state.windows.map((win: DeskWindow): WindowIn => ({
    id: win.id, app: appKey(withoutFile(win.app)), name: entryOf(win).name, appName: entryFor(withoutFile(win.app)).name,
    minimised: win.minimised, asking: waits.has(String(win.id)), task: win.task ?? null,
  }));
  const widthPx: number = area?.w ?? 0;
  const model: BarModel = barModel({
    spec, widthPx, startWord, fingers, windows, focused: state.focused, filled: frontWindow(state.windows)?.mode === 'maximised', tasks: state.tasks,
    desks: strip.desks, current, away: org.open, suspended: suspended.boxes.length, boxesMost: mostBoxes(widthPx, phone),
    call: call?.reading ?? null, vpn: vpn?.state ?? null, seen, now,
    // undefined is the reader's own format, which is the one asked for.
    locale: undefined,
  });
  return { model, hands: { toCall: call?.back ?? null, toVpn: vpn?.open ?? null } };
}

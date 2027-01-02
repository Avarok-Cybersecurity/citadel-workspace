/**
 * Everything a start bar draws, computed once and handed to whichever bar is in use: the windows
 * laid out to fit, the desktops, the suspended boxes' count, the call, the VPN, the clock, and
 * whether the window in front fills the screen. A bar holds none of this itself.
 */
import type { DeskTask } from '../window-types';
import { barLayout, type BarLayout } from './bar-fit';
import { forFingers, type BarFit, type BarSpec } from './bar-spec';
import { barDesks, barWindows, type BarDesk, type BarWindow, type WindowIn } from './bar-state';
import { barCall, barClock, vpnShown, VPN_WORDS, type BarCall, type BarClock, type CallReading, type VpnState } from './bar-status';

export interface BarModelInput {
  readonly spec: BarSpec;
  readonly widthPx: number;
  readonly startWord: boolean;
  /** The pointer is a finger: every control is then a finger wide. */
  readonly fingers: boolean;
  readonly windows: readonly WindowIn[];
  readonly focused: number | null;
  /** The window in front fills the screen. */
  readonly filled: boolean;
  readonly tasks: readonly DeskTask[];
  readonly desks: readonly { readonly id: string; readonly name: string }[];
  readonly current: string;
  /** The organisation is open over the desktops. */
  readonly away: boolean;
  readonly suspended: number;
  readonly boxesMost: number;
  readonly call: CallReading | null;
  readonly vpn: VpnState | null;
  /** Someone else sees this desktop (lib/desktop/seen-by-others.ts). */
  readonly seen: boolean;
  readonly now: number;
  /** undefined: the reader's own. */
  readonly locale: string | undefined;
}

export interface BarVpn { readonly state: VpnState; readonly shown: string; readonly words: string }

export interface BarModel {
  readonly windows: readonly BarWindow[];
  readonly layout: BarLayout;
  /** The measures it was laid out with, which are the ones to draw it with. */
  readonly fit: BarFit;
  readonly desks: readonly BarDesk[];
  readonly call: BarCall | null;
  readonly vpn: BarVpn | null;
  readonly clock: BarClock;
  readonly filled: boolean;
  /** Someone else sees this desktop: a bar then shows nothing that is older than what the desktop itself shows. */
  readonly seen: boolean;
  /** The room the bar takes from the windows, px. */
  readonly keep: number;
}

export function barModel(input: BarModelInput): BarModel {
  const windows: BarWindow[] = barWindows(input.windows, input.focused);
  const clock: BarClock = barClock(input.now, input.locale);
  const vpn: BarVpn | null = input.vpn === null ? null : { state: input.vpn, shown: vpnShown(input.vpn), words: VPN_WORDS[input.vpn] };
  const fit: BarFit = input.fingers ? forFingers(input.spec.fit) : input.spec.fit;
  const layout: BarLayout = barLayout({
    fit, widthPx: input.widthPx, startWord: input.startWord, windows, tasks: input.tasks, desks: input.desks.length, suspended: input.suspended, boxesMost: input.boxesMost,
    call: input.call !== null, vpnWord: vpn === null ? null : vpn.shown, clockLetters: clock.letters, timeLetters: clock.time.length,
  });
  return {
    windows, layout, fit, desks: barDesks(input.desks, input.current, input.away), call: input.call === null ? null : barCall(input.call), vpn, clock,
    filled: input.filled, seen: input.seen, keep: input.filled ? input.spec.room.filled : input.spec.room.rest,
  };
}

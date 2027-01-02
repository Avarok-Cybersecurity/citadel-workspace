/**
 * A start bar: the bar at the foot of the desktop, as a thing a person chooses apart from the
 * look. A bar is three things, and can reach nothing else:
 *  - its description (`spec`, lib/desktop/bars/bar-spec.ts): its name, its measures, the room it
 *    takes. Data; the model that decides what fits reads the same numbers its stylesheet does.
 *  - its arrangement (`Bar` from md up, `Foot` on a phone): where the shared parts (./parts)
 *    stand and how the bar moves. It is handed the model (lib/desktop/bars/bar-model.ts), worked
 *    out once for every bar, and keeps no state of the desktop.
 *  - its stylesheet, every rule under `.sb[data-bar='<id>']`, drawn with the look's `--sb-*`
 *    tokens (each look's own sheet sets them). A bar names no look, and a look no bar; where one
 *    pair needs a value of its own it is in ./pairs.css and nowhere else.
 *
 * Each bar is a chunk of its own, fetched when it is the one chosen.
 */
import type { ComponentType } from 'react';
import type { BarModel } from '@/lib/desktop/bars/bar-model';
import type { BarSpec } from '@/lib/desktop/bars/bar-spec';
import type { DeskChromeProps } from '../looks/desk-look';

/** What the bar can do about a call or the VPN; null where there is nothing to do. */
export interface BarHands { readonly toCall: (() => void) | null; readonly toVpn: (() => void) | null }

export interface StartBarProps {
  readonly shell: DeskChromeProps;
  readonly model: BarModel;
  readonly spec: BarSpec;
  readonly hands: BarHands;
}

export interface StartBar {
  readonly spec: BarSpec;
  readonly Bar: ComponentType<StartBarProps>;
  readonly Foot: ComponentType<StartBarProps>;
}

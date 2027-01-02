/**
 * Baseline: the familiar bar across the whole foot, drawn as the top bar's twin: the same
 * surface, no lines, one shape of control, and a light on the edge under what is running. Start
 * in the corner, then the search, the windows by name, Tidy; at the far end the desktops, what
 * is suspended against the clock, a call, the VPN, and the time with the day.
 */
import { Zones } from '../parts/Zones';
import { PlateFace } from '../parts/window-face';
import type { StartBarProps } from '../start-bar';

export function Baseline(props: StartBarProps): JSX.Element {
  return <Zones {...props} plate={24} face={PlateFace} desksWith="system" menuAt="start" />;
}

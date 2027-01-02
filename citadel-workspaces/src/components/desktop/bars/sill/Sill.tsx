/**
 * Sill: the notch's twin at the foot. Black in both schemes, it rises out of the lower edge and
 * is only as wide as what it holds, centred; while the window in front fills the screen it runs
 * the whole width. A call is the notch's own green light, travelling along its upper edge.
 */
import { Zones } from '../parts/Zones';
import { PlateFace } from '../parts/window-face';
import type { StartBarProps } from '../start-bar';

export function Sill(props: StartBarProps): JSX.Element {
  return <Zones {...props} plate={26} face={PlateFace} desksWith="system" menuAt="center" />;
}

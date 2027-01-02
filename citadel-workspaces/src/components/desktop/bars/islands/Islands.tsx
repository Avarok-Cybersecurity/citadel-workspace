/**
 * Islands: three glass islands set as the top bar is set: Start and the search at the left, the
 * windows, Tidy and the desktops in the middle under the notch, the system's end at the right.
 * They stand off the edge; when they meet (the model folds the search then) they join into one
 * shelf, and while the window in front fills the screen the shelf lies on the edge.
 */
import { Zones } from '../parts/Zones';
import { PlateFace } from '../parts/window-face';
import type { StartBarProps } from '../start-bar';

export function Islands(props: StartBarProps): JSX.Element {
  return <Zones {...props} plate={26} face={PlateFace} desksWith="windows" menuAt="start" />;
}

/**
 * Shelf: a tall bar on which every window stands as a small picture of itself, its name under
 * it. The pictures are this component's, held in its memory while it is drawn and gone with it
 * (use-window-pictures.ts); a window that cannot give a true picture, and every window while
 * someone else sees the desktop, stands as its app's icon on a plain card (PictureFace.tsx).
 */
import { PICTURE_LIMITS } from '@/lib/desktop/bars/window-pictures';
import type { BarWindow } from '@/lib/desktop/bars/bar-state';
import { Zones } from '../parts/Zones';
import type { StartBarProps } from '../start-bar';
import { DOM_PICTURES } from './dom-pictures';
import { PictureFace, PicturesProvider } from './PictureFace';
import { useWindowPictures } from './use-window-pictures';

/** A window just left is pictured once the change has been painted; one that has no picture, once it has rested in front this long. */
const LEAVE_MS: number = 150;
const REST_MS: number = 1200;

export function Shelf(props: StartBarProps): JSX.Element {
  const { model } = props;
  const front: number | null = model.windows.find((w: BarWindow): boolean => w.standing === 'front')?.id ?? null;
  const pictureOf: (id: number) => HTMLCanvasElement | null = useWindowPictures(DOM_PICTURES, {
    open: model.windows.map((w: BarWindow): number => w.id), front, seen: model.seen, limits: PICTURE_LIMITS, leaveMs: LEAVE_MS, restMs: REST_MS,
  });
  return (
    <PicturesProvider value={pictureOf}>
      <Zones {...props} plate={18} face={PictureFace} desksWith="system" menuAt="start" />
    </PicturesProvider>
  );
}

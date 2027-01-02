/**
 * What stands for a window in a bar, before its name: most bars show its app's plate, one shows
 * a small picture of the window itself. A bar says which; the parts draw whichever they are
 * handed, for one window and for an app's windows standing together alike.
 */
import type { ComponentType } from 'react';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';

export interface FaceProps {
  /** The windows it stands for: one, or an app's several. */
  readonly ids: readonly number[];
  readonly entry: DeskEntry;
  /** The plate's size in this bar, px. */
  readonly plate: number;
}
export type WindowFace = ComponentType<FaceProps>;

/** The app's plate. */
export function PlateFace({ entry, plate }: FaceProps): JSX.Element {
  return <DeskGlyph entry={entry} size={plate} />;
}

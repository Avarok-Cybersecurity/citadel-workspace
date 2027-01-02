/**
 * What stands for a window on the Shelf: its picture where one is held, with its app's plate on
 * the corner; otherwise its app's icon on a plain card, never something made to look like a
 * picture. An app's windows together stand as a fan of up to three.
 */
import { createContext, useContext, useLayoutEffect, useRef, type Context, type Provider, type RefObject } from 'react';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import type { FaceProps } from '../parts/window-face';

/** How many of an app's windows the fan shows (lib/desktop/bars/builtin/shelf.ts `stackMost` gives it the room). */
const FAN: number = 3;
type PictureOf = (id: number) => HTMLCanvasElement | null;

const Pictures: Context<PictureOf | null> = createContext<PictureOf | null>(null);
export const PicturesProvider: Provider<PictureOf | null> = Pictures.Provider;

function Picture({ picture }: { picture: HTMLCanvasElement }): JSX.Element {
  const box: RefObject<HTMLSpanElement> = useRef<HTMLSpanElement>(null);
  // The picture is a canvas the Shelf already holds: it is shown as it is, not copied and not read back.
  useLayoutEffect((): (() => void) => {
    const el: HTMLSpanElement | null = box.current;
    el?.replaceChildren(picture);
    return (): void => { el?.replaceChildren(); };
  }, [picture]);
  return <span ref={box} className="sb-pic" data-kind="picture" data-testid="desk-picture" />;
}

function Card({ entry }: { entry: DeskEntry }): JSX.Element {
  return <span className="sb-pic" data-kind="card" data-testid="desk-picture-card"><DeskGlyph entry={entry} size={20} /></span>;
}

export function PictureFace({ ids, entry, plate }: FaceProps): JSX.Element {
  const pictureOf: PictureOf | null = useContext(Pictures);
  if (pictureOf === null) throw new Error('PictureFace is drawn outside the Shelf, which holds the pictures');
  const shown: readonly number[] = ids.slice(0, FAN);
  const pictured: boolean = shown.some((id: number): boolean => pictureOf(id) !== null);
  return (
    <span className="sb-pics" aria-hidden="true" data-fan={shown.length}>
      {shown.map((id: number): JSX.Element => { const picture: HTMLCanvasElement | null = pictureOf(id); return picture === null ? <Card key={`card-${id}`} entry={entry} /> : <Picture key={`picture-${id}`} picture={picture} />; })}
      {pictured && <span className="sb-pic-plate"><DeskGlyph entry={entry} size={plate} /></span>}
    </span>
  );
}

/**
 * The text in one circle of an AvatarGroup, centred in the part of the circle that stays in sight and
 * no wider than it. The room is `labelRoom`'s and the size `labelFontPx`'s (avatar-group-layout.ts);
 * this only reads how wide the text is in the font the browser found, which no table can know.
 */
import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { LABEL_PX, labelFontPx, labelRoom, type AvatarGroupSize, type LabelRoom } from './avatar-group-layout';

interface CircleLabelProps {
  text: string;
  size: AvatarGroupSize;
  /** The first circle is covered by nothing. */
  isFirst: boolean;
}

export function CircleLabel({ text, size, isFirst }: CircleLabelProps): JSX.Element {
  const ref: MutableRefObject<HTMLSpanElement | null> = useRef<HTMLSpanElement | null>(null);
  const basePx: number = LABEL_PX[size];
  const { widthPx, shiftPx }: LabelRoom = labelRoom(size, isFirst);
  const [fontPx, setFontPx] = useState<number>(basePx);
  useLayoutEffect((): void => {
    if (ref.current === null) return;
    // Computed, not a bounding rect: a dialog or a page still animating in scales its rects.
    const style: CSSStyleDeclaration = getComputedStyle(ref.current);
    const naturalPx: number = (parseFloat(style.width) * basePx) / parseFloat(style.fontSize);
    // No layout (jsdom, display: none) gives no width: the text stays at its full size.
    setFontPx(Number.isFinite(naturalPx) ? labelFontPx(naturalPx, basePx, widthPx) : basePx);
  }, [text, basePx, widthPx]);
  return (
    <span ref={ref} className="relative inline-block whitespace-nowrap leading-none" style={{ fontSize: fontPx, left: shiftPx }} data-testid="avatar-group-label">
      {text}
    </span>
  );
}

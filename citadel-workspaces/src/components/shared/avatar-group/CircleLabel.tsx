/**
 * The text in one circle of an AvatarGroup, centred in the part of the circle that stays in sight and
 * no wider than it. `fitLabel` (avatar-group-layout.ts) decides; this only reads how wide and how tall
 * the text is drawn in the font the browser found, which no table can know.
 */
import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { LABEL_PX, fitLabel, type AvatarGroupSize, type LabelFit, type LabelInk } from './avatar-group-layout';

/** Large enough that rounding in the canvas's metrics does not matter. */
const PROBE_PX: number = 100;

interface CircleLabelProps {
  text: string;
  size: AvatarGroupSize;
  /** The first circle is covered by nothing. */
  isFirst: boolean;
}

/** The text's width with `el` set in `fontPx` type; NaN where there is no layout (jsdom). */
function widthAt(el: HTMLElement, fontPx: number): number {
  el.style.fontSize = `${fontPx}px`;
  // Computed, not a bounding rect: a dialog or a page still animating in scales its rects.
  return parseFloat(getComputedStyle(el).width);
}

/** LabelInk.reachEm for `text` in the font `el` wears. Its line box is 1em, so its middle is the font's own. */
function reachEm(el: HTMLElement, text: string): number {
  const context: CanvasRenderingContext2D | null = document.createElement('canvas').getContext('2d');
  if (context === null) throw new Error('CircleLabel: this browser gave no 2d canvas context to measure text with');
  const { fontWeight, fontFamily }: CSSStyleDeclaration = getComputedStyle(el);
  context.font = `${fontWeight} ${PROBE_PX}px ${fontFamily}`;
  const m: TextMetrics = context.measureText(text);
  const middle: number = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
  return Math.max(m.actualBoundingBoxAscent - middle, m.actualBoundingBoxDescent + middle) / PROBE_PX;
}

export function CircleLabel({ text, size, isFirst }: CircleLabelProps): JSX.Element {
  const ref: MutableRefObject<HTMLSpanElement | null> = useRef<HTMLSpanElement | null>(null);
  const [{ fontPx, shiftPx }, setFit] = useState<LabelFit>({ fontPx: LABEL_PX[size], shiftPx: 0 });
  useLayoutEffect((): void => {
    const el: HTMLSpanElement | null = ref.current;
    if (el === null || !Number.isFinite(widthAt(el, LABEL_PX[size]))) return;
    const ink: LabelInk = { widthAt: (px: number): number => widthAt(el, px), reachEm: reachEm(el, text) };
    // The last size asked about is the one returned, so the element already wears it.
    setFit(fitLabel(ink, LABEL_PX[size], size, isFirst));
  }, [text, size, isFirst]);
  // transition-none: under reduced motion index.css gives everything a 0.01ms transition, and a font size
  // in transition still reads as its old width.
  return (
    <span ref={ref} className="relative inline-block whitespace-nowrap leading-none transition-none" style={{ fontSize: fontPx, left: shiftPx }} data-testid="avatar-group-label">
      {text}
    </span>
  );
}

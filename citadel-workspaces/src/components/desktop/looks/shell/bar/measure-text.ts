/** How wide a piece of text is drawn, in CSS px, without drawing it: what the bar is shared out by. */
export type MeasureText = (text: string, weight: number) => number;

/** A letter's width where the page cannot say (no canvas off the page): wider than most, so nothing is promised room it has not. */
const ROUGHLY: number = 8;
const SIZE: string = '13px';

export function textMeasure(family: string): MeasureText {
  const pen: OffscreenCanvasRenderingContext2D | null = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  return (text: string, weight: number): number => {
    if (pen === null) return text.length * ROUGHLY;
    pen.font = `${weight} ${SIZE} ${family}`;
    return Math.ceil(pen.measureText(text).width);
  };
}

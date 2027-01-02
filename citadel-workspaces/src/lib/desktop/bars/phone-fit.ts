/**
 * A start bar on a phone: one row of things at least 44 px wide, and what of it gives way on a
 * narrow screen. Pure. Every bar is this row on a phone, so its measures are here and not in a
 * bar's description; PhoneFoot hands the same numbers to the stylesheet.
 *
 * In order: Start, the search, the open windows as one chip (their plates overlapped, and how
 * many), which desktop this is, what is suspended, and a call (or else the VPN).
 */
import { BOX_GAP } from './bar-spec';

export const PHONE = {
  /** Left and right together. */
  pad: 12, gap: 3, start: 46, find: 44,
  /** The desktop chip: its number alone, and what "of n" adds. */
  desk: 44, deskWords: 30,
  box: 44, call: 48, vpn: 44,
  /** The windows chip: its padding, its first plate, each plate after it, and the count. */
  winsPad: 12, plate: 28, plateStep: 16, count: 22,
  platesMost: 3,
} as const;

export interface PhoneInput {
  readonly widthPx: number;
  /** The open windows, the launcher's own left out. */
  readonly windows: number;
  readonly suspended: boolean;
  readonly call: boolean;
  readonly vpn: boolean;
  /** The most the row stands in from the screen's sides, both together (a bar that floats); it stands in by less where its tightest shape needs the room. */
  readonly insetMost: number;
}
export interface PhoneLayout {
  /** How many plates the windows chip shows; 0 when no window is open and the chip is not drawn. */
  readonly plates: number;
  /** The number of windows is written beside the plates. */
  readonly count: boolean;
  /** "of n" stands beside the desktop's number. */
  readonly deskWords: boolean;
  /** What the row takes. */
  readonly widthPx: number;
  /** What it stands in from the screen's sides, both together. */
  readonly inset: number;
}

const winsWidth = (plates: number, count: boolean): number => (plates === 0 ? 0 : PHONE.winsPad + PHONE.plate + (plates - 1) * PHONE.plateStep + (count ? PHONE.count : 0));

export function phoneLayout(input: PhoneInput): PhoneLayout {
  const status: number = input.call ? PHONE.call : input.vpn ? PHONE.vpn : 0;
  const parts: number[] = [PHONE.start, PHONE.find, ...(input.windows > 0 ? [0] : []), PHONE.desk, ...(input.suspended ? [PHONE.box] : []), ...(status > 0 ? [status] : [])];
  const fixed: number = PHONE.pad + parts.reduce((sum: number, w: number): number => sum + w, 0) + (parts.length - 1) * PHONE.gap;
  const count: boolean = input.windows > 1;
  const most: number = Math.min(input.windows, PHONE.platesMost);
  // The words give way before the second plate does: which desktop this is, is said by its number anyway.
  const wanted: readonly (readonly [number, boolean])[] = [[3, true], [2, true], [2, false], [1, false]];
  const tightest: number = fixed + winsWidth(Math.min(1, most), count);
  const inset: number = Math.max(0, Math.min(input.insetMost, input.widthPx - tightest));
  const shapes: PhoneLayout[] = [];
  for (const [plates, deskWords] of wanted) {
    const shown: number = Math.min(plates, most);
    if (shapes.some((s: PhoneLayout): boolean => s.plates === shown && s.deskWords === deskWords)) continue;
    shapes.push({ plates: shown, count, deskWords, inset, widthPx: fixed + winsWidth(shown, count) + (deskWords ? PHONE.deskWords : 0) });
  }
  return shapes.find((shape: PhoneLayout): boolean => shape.widthPx <= input.widthPx - inset) ?? shapes[shapes.length - 1];
}

export const phoneVars = (): Record<string, string> => ({
  '--sb-start': `${PHONE.start}px`, '--sb-find': '176px', '--sb-find-icon': `${PHONE.find}px`, '--sb-plate': `${PHONE.plate}px`, '--sb-plate-step': `${PHONE.plateStep}px`,
  '--sb-count': `${PHONE.count}px`, '--sb-desk': `${PHONE.desk}px`, '--sb-box': `${PHONE.box}px`, '--sb-box-gap': `${BOX_GAP}px`, '--sb-call': `${PHONE.call}px`, '--sb-vpn': `${PHONE.vpn}px`, '--sb-between': `${PHONE.gap}px`,
});

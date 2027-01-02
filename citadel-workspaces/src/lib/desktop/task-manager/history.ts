/** The last minute of a page's figures, and the line drawn of it: where a point stands is when it was read, so a pause is a gap and never a flat line. Pure. */
export interface Point { readonly at: number; readonly mem: number | null; readonly cpu: number | null; readonly up: number | null; readonly dn: number | null }
export type Series = Exclude<keyof Point, 'at'>;

export const SPAN_MS: number = 60_000;
/** Two readings further apart than this have nothing known between them. */
export const GAP_MS: number = 12_000;

export const withPoint = (history: readonly Point[], point: Point): readonly Point[] => [...history.filter((p: Point): boolean => point.at - p.at <= SPAN_MS && p.at < point.at), point];

/** How the line of `series` runs in a `width` by `height` box whose right edge is the newest reading; empty until there are two to join. */
export function pathOf(history: readonly Point[], series: Series, max: number, width: number, height: number): string {
  const now: number = history[history.length - 1]?.at ?? 0;
  let last: number | null = null;
  const parts: string[] = [];
  for (const p of history) {
    const n: number | null = p[series];
    if (n === null) { last = null; continue; }
    const x: number = width - ((now - p.at) / SPAN_MS) * width;
    parts.push(`${last === null || p.at - last > GAP_MS ? 'M' : 'L'}${x.toFixed(1)} ${(height - Math.min(1, Math.max(0, n / max)) * height).toFixed(1)}`);
    last = p.at;
  }
  return parts.length < 2 ? '' : parts.join('');
}

/** What is under that line, down to the foot of a box `height` high: each run of it closed by itself. */
export const areaOf = (path: string, height: number): string => path.split('M').filter((run: string): boolean => run.includes('L')).map((run: string): string => {
  const points: readonly string[] = run.split('L');
  const x = (i: number): string => points[i].split(' ')[0];
  return `M${run}L${x(points.length - 1)} ${height}L${x(0)} ${height}Z`;
}).join('');

/** The reading nearest to `ago` ms before the newest; null where there is none near it. */
export function pointAt(history: readonly Point[], ago: number): Point | null {
  const want: number = (history[history.length - 1]?.at ?? 0) - ago;
  const near: Point | undefined = [...history].sort((a: Point, b: Point): number => Math.abs(a.at - want) - Math.abs(b.at - want))[0];
  return near === undefined || Math.abs(near.at - want) > GAP_MS ? null : near;
}

const STEPS: readonly number[] = [1, 2, 4, 6, 8, 10, 20, 40, 60, 80, 100, 200, 400, 600, 800, 1000];
/** The top of an axis that `value` fits under with room to spare, a whole number of `base` powers: 1024 for bytes, 1000 for the rest. */
export function roundTop(value: number, base: 1000 | 1024): number {
  const unit: number = base ** Math.max(0, Math.floor(Math.log(Math.max(1, value)) / Math.log(base)));
  return unit * (STEPS.find((s: number): boolean => s * unit >= value * 1.1) ?? 2000);
}
/** The top of an axis of percentages. */
export const percentTop = (value: number): number => [10, 20, 40, 60].find((top: number): boolean => value * 1.1 <= top) ?? 100;

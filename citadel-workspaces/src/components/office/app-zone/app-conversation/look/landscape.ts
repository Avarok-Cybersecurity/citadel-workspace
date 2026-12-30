/**
 * The landscape of the "landscape" skin: six ridges and two contour lines from fixed numbers, so
 * the picture is the same every time and nothing is fetched. Pure: the paths, as SVG `d` strings.
 */
type Ridge = readonly [base: number, amp: number, f: number, p: number, peak: number];

const RIDGES: readonly Ridge[] = [[330, 46, 1.3, 0.2, 250], [410, 52, 1.7, 1.9, 930], [500, 56, 2.1, 3.3, 585], [600, 48, 2.6, 0.9, 1180], [700, 40, 3.2, 4.4, 330]];
const WIDTH: number = 1440;
export const LANDSCAPE_BOX: string = `0 0 ${WIDTH} 800`;

function ridgeY(x: number, [base, amp, f, p, peak]: Ridge): number {
  const t: number = (x / WIDTH) * Math.PI * 2;
  const s: number = 0.55 * Math.sin(t * f + p) + 0.3 * Math.sin(t * f * 2.3 + p * 1.7) + 0.15 * Math.sin(t * f * 5.1 + p * 0.6);
  const pk: number = peak > 0 ? Math.max(0, 1 - Math.abs(x - peak) / 330) ** 1.6 * amp * 1.5 : 0;
  return base - amp * s - pk;
}

function ridge(r: Ridge): string {
  let d: string = 'M0 800';
  for (let x: number = 0; x <= WIDTH; x += 20) d += ` L${x} ${ridgeY(x, r).toFixed(1)}`;
  return `${d} L${WIDTH} 800Z`;
}

function contour(base: number, amp: number, f: number, p: number): string {
  let d: string = '';
  for (let x: number = 0; x <= WIDTH; x += 24) {
    const t: number = (x / WIDTH) * Math.PI * 2;
    d += `${x > 0 ? ' L' : 'M'}${x} ${(base + amp * (Math.sin(t * f + p) + 0.4 * Math.sin(t * f * 3.1 + p))).toFixed(1)}`;
  }
  return d;
}

export interface LandscapePaths { readonly contours: readonly string[]; readonly ridges: readonly string[] }

let drawn: LandscapePaths | null = null;

/** Far to near. Worked out once: the numbers never change. */
export function landscapePaths(): LandscapePaths {
  drawn ??= { contours: [contour(210, 26, 1.4, 0.4), contour(262, 34, 1.1, 2.1)], ridges: RIDGES.map(ridge) };
  return drawn;
}

/**
 * Where the graph's cards and lines go. The agent owns the layout (each node's x, y on its grid,
 * this device at the centre), so this only fits it to the canvas: the layout is scaled to fill at
 * most 1100 by 640, squeezed on a phone and, less, in a page, which is neither as wide nor as tall
 * as the dialog (a card there would otherwise be drawn too small to read), and each
 * line is a bezier leaving its cards sideways or vertically, whichever crosses fewer other cards.
 */
import type { GraphNode } from './model';

export interface Size { halfW: number; halfH: number }
export type Point = readonly [number, number];

export const CARD: Readonly<Record<'wide' | 'phone', Size>> = { wide: { halfW: 96, halfH: 30 }, phone: { halfW: 75, halfH: 30 } };
/** Where the graph is drawn: the wide dialog, a page among other cards, or a phone. */
export type GraphFrame = 'dialog' | 'page' | 'phone';
const SQUEEZE: Readonly<Record<GraphFrame, { x: number; y: number }>> = { dialog: { x: 1, y: 1 }, page: { x: 0.85, y: 0.72 }, phone: { x: 0.5, y: 0.8 } };
const SPAN: Readonly<{ w: number; h: number }> = { w: 1100, h: 640 };

const extent = (vs: readonly number[]): number => (vs.length === 0 ? 0 : Math.max(...vs) - Math.min(...vs));

/** Each node's centre on the canvas. */
export function placeNodes(nodes: readonly GraphNode[], frame: GraphFrame): Map<string, Point> {
  const xs: number[] = nodes.map((n: GraphNode): number => n.x);
  const ys: number[] = nodes.map((n: GraphNode): number => n.y);
  const sx: number = extent(xs); const sy: number = extent(ys);
  const scale: number = Math.min(sx === 0 ? Infinity : SPAN.w / sx, sy === 0 ? Infinity : SPAN.h / sy);
  const k: number = Number.isFinite(scale) ? scale : 1;
  const x0: number = xs.length === 0 ? 0 : Math.min(...xs); const y0: number = ys.length === 0 ? 0 : Math.min(...ys);
  const out: Map<string, Point> = new Map();
  for (const n of nodes) {
    const x: number = (n.x - x0) * k; const y: number = (n.y - y0) * k;
    out.set(n.id, [x * SQUEEZE[frame].x, y * SQUEEZE[frame].y]);
  }
  return out;
}

interface Curve { s: Point; c1: Point; c2: Point; t: Point }

function curve(a: Point, b: Point, sideways: boolean, size: Size): Curve {
  if (sideways) {
    const g: number = Math.sign(b[0] - a[0]) || 1;
    const s: Point = [a[0] + g * size.halfW, a[1]];
    const t: Point = [b[0] - g * size.halfW, b[1]];
    const o: number = Math.max(40, Math.abs(t[0] - s[0]) * 0.5);
    return { s, t, c1: [s[0] + g * o, s[1]], c2: [t[0] - g * o, t[1]] };
  }
  const g: number = Math.sign(b[1] - a[1]) || 1;
  const s: Point = [a[0], a[1] + g * size.halfH];
  const t: Point = [b[0], b[1] - g * size.halfH];
  const o: number = Math.max(30, Math.abs(t[1] - s[1]) * 0.5);
  return { s, t, c1: [s[0], s[1] + g * o], c2: [t[0], t[1] - g * o] };
}

/** The point at `u` (0-1) along a cubic bezier. */
function at(c: Curve, u: number): Point {
  const v: number = 1 - u;
  const p = (i: 0 | 1): number => v * v * v * c.s[i] + 3 * v * v * u * c.c1[i] + 3 * v * u * u * c.c2[i] + u * u * u * c.t[i];
  return [p(0), p(1)];
}

function crossings(c: Curve, others: readonly Point[], size: Size): number {
  let n: number = 0;
  for (let i: number = 1; i < 24; i++) {
    const [x, y] = at(c, i / 24);
    for (const [mx, my] of others) if (Math.abs(x - mx) < size.halfW + 8 && Math.abs(y - my) < size.halfH + 8) n++;
  }
  return n;
}

export interface EdgeGeometry {
  /** SVG path data. */
  d: string;
  start: Point;
  end: Point;
  mid: Point;
  /** Places on the line a caption may stand, the middle first. */
  along: readonly Point[];
}

const CAPTION_AT: readonly number[] = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];

/** Something already drawn that a caption must not cover. */
export interface Drawn { at: Point; size: Size }

/** The first place along a line where a caption of `size` covers nothing drawn; null when there is none. */
export function clearSpot(along: readonly Point[], size: Size, drawn: readonly Drawn[]): Point | null {
  const covers = ([x, y]: Point, d: Drawn): boolean => Math.abs(x - d.at[0]) < size.halfW + d.size.halfW && Math.abs(y - d.at[1]) < size.halfH + d.size.halfH;
  return along.find((p: Point): boolean => !drawn.some((d: Drawn): boolean => covers(p, d))) ?? null;
}

/** The line between two cards, given every other card's centre. */
export function edgeGeometry(a: Point, b: Point, others: readonly Point[], size: Size): EdgeGeometry {
  const prefer: boolean = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) * 1.15;
  const first: Curve = curve(a, b, prefer, size);
  const second: Curve = curve(a, b, !prefer, size);
  const c: Curve = crossings(second, others, size) < crossings(first, others, size) ? second : first;
  const f = (p: Point): string => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  return { d: `M${f(c.s)}C${f(c.c1)} ${f(c.c2)} ${f(c.t)}`, start: c.s, end: c.t, mid: at(c, 0.5), along: CAPTION_AT.map((u: number): Point => at(c, u)) };
}

/** How fast traffic dots move along a line, from its throughput (unmeasured: the slowest): a log scale, px per second. */
export function dotSpeed(throughputKbps: number | null): number {
  return 30 + 30 * Math.log2(1 + (throughputKbps ?? 0) / 1000);
}

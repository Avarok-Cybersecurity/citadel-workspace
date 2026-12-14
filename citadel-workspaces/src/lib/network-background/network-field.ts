/**
 * The network background's simulation: drifting points, the links between near ones, and where
 * the page's text sits. Plain numbers in, plain numbers out: no canvas, no clock, no randomness of
 * its own (the generator is passed in), so every rule here is tested without a browser.
 *
 * Modelled on the approved design (pq-oauth Net.dc): one point per 16 000 CSS px² at density 1,
 * held between 14 and 110; about one in eight is a glowing hub; points closer than 150px are
 * joined, fading with distance; a point that drifts 20px past an edge comes back on the other side.
 */

export interface FieldNode {
  x: number;
  y: number;
  /** Drift in CSS px per 60 Hz frame. */
  vx: number;
  vy: number;
  radius: number;
  hub: boolean;
}

export interface FieldSize {
  width: number;
  height: number;
}

/** A pair of points close enough to be joined, and how strongly (1 when touching, 0 at LINK_DISTANCE_PX). */
export interface FieldLink {
  a: FieldNode;
  b: FieldNode;
  strength: number;
}

export const FIELD_RULES: {
  readonly areaPerNodePx2: number;
  readonly minNodes: number;
  readonly maxNodes: number;
  readonly hubShare: number;
  readonly linkDistancePx: number;
  readonly wrapMarginPx: number;
  readonly maxDriftPerFrame: number;
  readonly frameMs: number;
  /** A step after a long gap (a background tab, a debugger) moves at most this many frames' worth. */
  readonly maxStepFrames: number;
  readonly maxDevicePixelRatio: number;
} = {
  areaPerNodePx2: 16_000,
  minNodes: 14,
  maxNodes: 110,
  hubShare: 0.12,
  linkDistancePx: 150,
  wrapMarginPx: 20,
  maxDriftPerFrame: 0.09,
  frameMs: 1000 / 60,
  maxStepFrames: 3,
  maxDevicePixelRatio: 2,
};

/** A source of numbers in [0, 1). */
export type Random = () => number;

/** Park–Miller: the design's generator, so a seed draws the same field every time. */
export function seededRandom(seed: number): Random {
  let state: number = Math.max(1, Math.floor(Math.abs(seed)) % 2_147_483_647);
  return (): number => {
    state = (state * 16_807) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

export function nodeCount(size: FieldSize, density: number): number {
  const wanted: number = Math.round(((size.width * size.height) / FIELD_RULES.areaPerNodePx2) * density);
  return Math.max(FIELD_RULES.minNodes, Math.min(FIELD_RULES.maxNodes, wanted));
}

export function cappedPixelRatio(devicePixelRatio: number): number {
  return Math.min(Math.max(devicePixelRatio, 1), FIELD_RULES.maxDevicePixelRatio);
}

export function createField(size: FieldSize, density: number, random: Random): FieldNode[] {
  const drift = (): number => (random() - 0.5) * 2 * FIELD_RULES.maxDriftPerFrame;
  return Array.from({ length: nodeCount(size, density) }, (): FieldNode => ({
    x: random() * size.width,
    y: random() * size.height,
    vx: drift(),
    vy: drift(),
    radius: 1 + random() * 1.8,
    hub: random() < FIELD_RULES.hubShare,
  }));
}

function wrap(value: number, extent: number): number {
  const margin: number = FIELD_RULES.wrapMarginPx;
  if (value < -margin) return extent + margin;
  if (value > extent + margin) return -margin;
  return value;
}

/** Moves every point by `elapsedMs` of drift, in place, wrapping at the edges. */
export function stepField(nodes: FieldNode[], size: FieldSize, elapsedMs: number): void {
  const frames: number = Math.min(Math.max(elapsedMs, 0) / FIELD_RULES.frameMs, FIELD_RULES.maxStepFrames);
  for (const node of nodes) {
    node.x = wrap(node.x + node.vx * frames, size.width);
    node.y = wrap(node.y + node.vy * frames, size.height);
  }
}

export function fieldLinks(nodes: readonly FieldNode[]): FieldLink[] {
  const max: number = FIELD_RULES.linkDistancePx;
  const links: FieldLink[] = [];
  for (let i: number = 0; i < nodes.length; i += 1) {
    for (let j: number = i + 1; j < nodes.length; j += 1) {
      const a: FieldNode = nodes[i];
      const b: FieldNode = nodes[j];
      const distance: number = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance < max) links.push({ a, b, strength: 1 - distance / max });
    }
  }
  return links;
}

/**
 * How much of its full strength the network shows at a point: `quietLevel` inside the column the
 * page's text occupies (centred, `columnPx` wide), rising to 1 over `rampPx` beyond it. A column
 * as wide as the field makes all of it quiet; 0 makes none of it.
 */
export function quietFactor(x: number, size: FieldSize, columnPx: number, quietLevel: number, rampPx: number): number {
  const half: number = Math.min(columnPx, size.width) / 2;
  const beyond: number = Math.abs(x - size.width / 2) - half;
  if (beyond <= 0) return quietLevel;
  if (beyond >= rampPx) return 1;
  return quietLevel + (1 - quietLevel) * (beyond / rampPx);
}

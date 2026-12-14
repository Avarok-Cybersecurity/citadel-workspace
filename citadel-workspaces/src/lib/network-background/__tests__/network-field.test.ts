/** The simulation's rules, with a seeded generator: no canvas, no clock. */
import { describe, it, expect } from 'vitest';
import {
  FIELD_RULES, cappedPixelRatio, createField, fieldLinks, nodeCount, quietFactor, seededRandom, stepField,
  type FieldLink, type FieldNode, type FieldSize,
} from '../network-field';

const DESKTOP: FieldSize = { width: 1280, height: 800 };
const node = (x: number, y: number, vx: number = 0, vy: number = 0): FieldNode => ({ x, y, vx, vy, radius: 1, hub: false });

describe('network field', () => {
  it('scales the point count with the area and the density, held between 14 and 110', () => {
    expect(nodeCount(DESKTOP, 1)).toBe(64);
    expect(nodeCount(DESKTOP, 0.5)).toBe(32);
    expect(nodeCount({ width: 200, height: 200 }, 1)).toBe(FIELD_RULES.minNodes);
    expect(nodeCount({ width: 3840, height: 2160 }, 1)).toBe(FIELD_RULES.maxNodes);
  });

  it('caps the pixel ratio at 2 and never goes under 1', () => {
    expect(cappedPixelRatio(3)).toBe(2);
    expect(cappedPixelRatio(1.5)).toBe(1.5);
    expect(cappedPixelRatio(0.5)).toBe(1);
  });

  it('draws the same field from the same seed, about one hub in eight, inside the area', () => {
    const big: FieldSize = { width: 4000, height: 4000 };
    const a: FieldNode[] = createField(big, 1, seededRandom(7));
    expect(createField(big, 1, seededRandom(7))).toEqual(a);
    const hubs: number = a.filter((n: FieldNode): boolean => n.hub).length;
    expect(hubs / a.length).toBeGreaterThan(0.04);
    expect(hubs / a.length).toBeLessThan(0.22);
    for (const n of a) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThan(big.width);
      expect(Math.abs(n.vx)).toBeLessThanOrEqual(FIELD_RULES.maxDriftPerFrame);
    }
  });

  it('moves by elapsed time, and a long gap moves at most a few frames', () => {
    const nodes: FieldNode[] = [node(100, 100, 0.09, -0.09)];
    stepField(nodes, DESKTOP, FIELD_RULES.frameMs * 2);
    expect(nodes[0].x).toBeCloseTo(100.18);
    expect(nodes[0].y).toBeCloseTo(99.82);
    stepField(nodes, DESKTOP, 60_000);
    expect(nodes[0].x).toBeCloseTo(100.18 + 0.09 * FIELD_RULES.maxStepFrames);
  });

  it('wraps a point that drifts past the margin to the other side', () => {
    const nodes: FieldNode[] = [node(-20.05, 400, -0.09, 0), node(1300.05, 400, 0.09, 0)];
    stepField(nodes, DESKTOP, FIELD_RULES.frameMs);
    expect(nodes[0].x).toBe(DESKTOP.width + FIELD_RULES.wrapMarginPx);
    expect(nodes[1].x).toBe(-FIELD_RULES.wrapMarginPx);
  });

  it('joins points closer than 150px, fading with distance, and no others', () => {
    const links: FieldLink[] = fieldLinks([node(0, 0), node(75, 0), node(500, 0), node(0, 149)]);
    expect(links.map((l) => l.strength)).toEqual([0.5, expect.closeTo(1 / 150, 5)]);
    expect(fieldLinks([node(0, 0), node(150, 0)])).toEqual([]);
  });

  it('is quiet across the text column and full strength past the ramp', () => {
    expect(quietFactor(640, DESKTOP, 720, 0.3, 160)).toBe(0.3);
    expect(quietFactor(280, DESKTOP, 720, 0.3, 160)).toBe(0.3);
    expect(quietFactor(200, DESKTOP, 720, 0.3, 160)).toBeCloseTo(0.65);
    expect(quietFactor(10, DESKTOP, 720, 0.3, 160)).toBe(1);
    expect(quietFactor(10, DESKTOP, 0, 0.3, 160)).toBe(1);
    expect(quietFactor(10, { width: 390, height: 844 }, 720, 0.3, 160)).toBe(0.3);
  });
});

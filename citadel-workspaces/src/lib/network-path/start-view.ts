/**
 * Where a phone's map opens: at a size its smallest words can be read, on this device and what it
 * is using, rather than on everything at once. This device's card is always wholly in view; the
 * fit button shows the rest. Pure.
 */
import type { GraphEdge, TopologyGraph } from './model';
import type { Point, Size } from './layout';

/** A card's smallest words are 11.5px: drawn at its own size they can be read, any smaller not. */
export const READABLE_ZOOM: number = 1;
const MAX_ZOOM: number = 1.25;

export interface View { x: number; y: number; zoom: number }
/** The part of the canvas nothing is laid over, in px. */
export interface Room { left: number; top: number; width: number; height: number }

/** This device and the far end of each of its links in use. */
export function inUseByMe(graph: TopologyGraph): string[] {
  const far = (e: GraphEdge): string | null => (e.source === graph.meId ? e.target : e.target === graph.meId ? e.source : null);
  const used: (string | null)[] = [...graph.edges.values()].filter((e: GraphEdge): boolean => e.inUseBy.length > 0).map(far);
  return [graph.meId, ...new Set(used.filter((id: string | null): id is string => id !== null))];
}

/** Along one axis: `span` centred in `room` px, as far as `me` stays inside it. In canvas units. */
function startAt(me: [number, number], span: [number, number], room: number): number {
  const centred: number = (span[0] + span[1] - room) / 2;
  return Math.min(me[0], Math.max(me[1] - room, centred));
}

/** `me` first, then the other centres to bring in as far as they fit. */
export function startView(me: Point, others: readonly Point[], size: Size, room: Room): View {
  const box = (axis: 0 | 1, half: number): [number, number] => {
    const at: number[] = [me, ...others].map((p: Point): number => p[axis]);
    return [Math.min(...at) - half, Math.max(...at) + half];
  };
  const xs: [number, number] = box(0, size.halfW);
  const ys: [number, number] = box(1, size.halfH);
  const fits: number = Math.min(room.width / (xs[1] - xs[0]), room.height / (ys[1] - ys[0]));
  const zoom: number = Math.min(MAX_ZOOM, Math.max(READABLE_ZOOM, fits));
  const x: number = startAt([me[0] - size.halfW, me[0] + size.halfW], xs, room.width / zoom);
  const y: number = startAt([me[1] - size.halfH, me[1] + size.halfH], ys, room.height / zoom);
  return { x: room.left - x * zoom, y: room.top - y * zoom, zoom };
}

/**
 * The map of desktops one zoom out: built from what the page already knows and nothing else.
 * The tree gives each space's name, its level's name and what is inside it (only spaces the
 * person may see are in the page's tree at all); this device gives the windows the person left
 * open on each. Who else is there, and what they are doing, is not known to the page, so no tile
 * says it. Pure.
 */
import { appKey, type WindowApp } from './window-types';

/** A space, as the page's tree has it. `kind` is its level's name in the live schema ("Office"), never a fixed word. */
export interface MapNode { readonly id: string; readonly name: string; readonly kind: string; readonly parent: string | null; readonly children: readonly string[] }

export interface MapTile {
  readonly nodeId: string;
  readonly name: string;
  readonly kind: string;
  /** The level's own desktop, as against one inside it. */
  readonly own: boolean;
  /** The desktop the person is on. */
  readonly here: boolean;
  /** What this person left open there, each app once, in the order opened. */
  readonly apps: readonly WindowApp[];
}

export interface MapLevel { readonly nodeId: string; readonly name: string; readonly kind: string; readonly tiles: readonly MapTile[] }

/** Tiles drawn on one level: its own desktop and this many less one inside it. */
export const MAX_TILES: number = 48;

export interface MapStep { readonly nodeId: string; readonly name: string }
/** Where a desktop is, outermost first: the workspace, each space on the way down, the space itself. */
export function pathTo(from: string, node: (id: string) => MapNode | null): MapStep[] {
  const steps: MapStep[] = [];
  const walked: Set<string> = new Set();
  for (let at: MapNode | null = node(from); at !== null && !walked.has(at.id); at = at.parent === null ? null : node(at.parent)) {
    walked.add(at.id);
    steps.unshift({ nodeId: at.id, name: at.name });
  }
  return steps;
}

function distinct(apps: readonly WindowApp[]): WindowApp[] {
  const seen: Set<string> = new Set();
  return apps.filter((app: WindowApp): boolean => { if (app.kind === 'launcher' || seen.has(appKey(app))) return false; seen.add(appKey(app)); return true; });
}

export function mapLevels(from: string, node: (id: string) => MapNode | null, open: (id: string) => readonly WindowApp[]): MapLevel[] {
  const tile = (n: MapNode, own: boolean): MapTile => ({ nodeId: n.id, name: n.name, kind: n.kind, own, here: n.id === from, apps: distinct(open(n.id)) });
  const levels: MapLevel[] = [];
  const walked: Set<string> = new Set();
  for (let at: MapNode | null = node(from); at !== null && !walked.has(at.id); at = at.parent === null ? null : node(at.parent)) {
    walked.add(at.id);
    const inside: MapTile[] = at.children.slice(0, MAX_TILES - 1).flatMap((id: string): MapTile[] => { const child: MapNode | null = node(id); return child === null ? [] : [tile(child, false)]; });
    levels.push({ nodeId: at.id, name: at.name, kind: at.kind, tiles: [tile(at, true), ...inside] });
  }
  // A space with nothing inside it would be a map of one card, the desktop the person is already on: the first
  // level worth zooming out to is the one that shows it among others. Kept when it is all there is.
  return levels.length > 1 && levels[0].tiles.length === 1 ? levels.slice(1) : levels;
}

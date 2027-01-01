/**
 * Where every place of the organisation stands: the workspace on top, what is directly in it in a
 * row, and everything deeper in a column under that, indented by level; on a phone, one column.
 * Pure: places in, boxes and lines out. A name and the control that folds a place each have a
 * room of their own, so neither ever lies on a neighbour.
 */
import type { MapNode } from './desk-map';
import type { Rect } from './window-types';

export interface OrgPlace {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly depth: number;
  readonly parent: string | null;
  readonly children: readonly string[];
  /** Places inside it at any depth. */
  readonly inside: number;
}
export type OrgTree = ReadonlyMap<string, OrgPlace>;
export interface OrgBox { readonly id: string; readonly depth: number; /** The circle. */ readonly disc: Rect; readonly name: Rect; /** null for a place with nothing inside it. */ readonly fold: Rect | null }
export interface OrgLine { readonly from: string; readonly to: string; readonly d: string }
export interface OrgLayout { readonly boxes: ReadonlyMap<string, OrgBox>; readonly lines: readonly OrgLine[]; /** Top to bottom, column by column: the order of the keys. */ readonly order: readonly string[]; readonly w: number; readonly h: number }

/** The tree under `root`, from what the page has. A place whose parent the page does not have is not here: it cannot be said where it is. */
export function orgTree(root: string, node: (id: string) => MapNode | null): OrgTree {
  const tree: Map<string, OrgPlace> = new Map();
  const walk = (id: string, depth: number, parent: string | null): number => {
    const n: MapNode | null = node(id);
    if (n === null || tree.has(id)) return 0;
    const place: { -readonly [K in keyof OrgPlace]: OrgPlace[K] } = { id, name: n.name, kind: n.kind, depth, parent, children: [], inside: 0 };
    tree.set(id, place);
    const children: string[] = [];
    n.children.forEach((child: string): void => { const count: number = walk(child, depth + 1, id); if (count > 0) { children.push(child); place.inside += count; } });
    place.children = children;
    return place.inside + 1;
  };
  walk(root, 0, null);
  return tree;
}

/** The place at the top of the tree `from` is in. */
export function rootOf(from: string, node: (id: string) => MapNode | null): string {
  let at: string = from;
  for (const seen: Set<string> = new Set(); !seen.has(at);) { seen.add(at); const parent: string | null = node(at)?.parent ?? null; if (parent !== null && node(parent) !== null) at = parent; }
  return at;
}

export function ancestorsIn(tree: OrgTree, id: string): string[] {
  const up: string[] = [];
  for (let at: string | null = tree.get(id)?.parent ?? null; at !== null; at = tree.get(at)?.parent ?? null) up.push(at);
  return up;
}

/** Up to this many places all stand open at first; a larger organisation opens to its second level, with counts. */
export const OPEN_ALL: number = 24;
export function firstOpen(tree: OrgTree, here: string): ReadonlySet<string> {
  const all: OrgPlace[] = [...tree.values()];
  const open: Set<string> = new Set(all.filter((p: OrgPlace): boolean => p.depth === 0 || tree.size <= OPEN_ALL).map((p: OrgPlace): string => p.id));
  ancestorsIn(tree, here).forEach((id: string): void => { open.add(id); });
  return open;
}

export const FINGER: number = 44;
const ROOT: number = 80;
const TOP: number = 64;
const DEEP: number = 56;
const NAME_W: number = 176;
/** So that the third level still has its fold within 390 px. */
const PHONE_NAME_W: number = 128;
const ROW_GAP: number = 16;
const COLUMN_GAP: number = 28;
const PAD: number = 24;

interface Draft { boxes: Map<string, OrgBox>; lines: OrgLine[]; order: string[] }
/** Down the parent's middle and round to the child's near side. */
const elbow = (x: number, y: number, toX: number, toY: number): string => `M${x} ${y}V${toY - 10}Q${x} ${toY} ${Math.min(x + 10, toX)} ${toY}H${toX}`;

/** Everything open under `id`, each on a row of its own, from `y` down; returns where the next row starts and how far right it went. */
function column(tree: OrgTree, open: ReadonlySet<string>, id: string, from: { x: number; y: number }, y: number, size: number, nameW: number, draft: Draft): { y: number; right: number } {
  let at: number = y;
  let right: number = 0;
  for (const childId of open.has(id) ? tree.get(id)?.children ?? [] : []) {
    const child: OrgPlace | undefined = tree.get(childId);
    if (child === undefined) continue;
    const x: number = from.x + 20;
    const name: Rect = { x: x + size + 10, y: at, w: nameW, h: size };
    const fold: Rect | null = child.children.length === 0 ? null : { x: name.x + name.w + 4, y: at + (size - FINGER) / 2, w: FINGER, h: FINGER };
    draft.boxes.set(childId, { id: childId, depth: child.depth, disc: { x, y: at, w: size, h: size }, name, fold });
    draft.lines.push({ from: id, to: childId, d: elbow(from.x, from.y, x, at + size / 2) });
    draft.order.push(childId);
    const under: { y: number; right: number } = column(tree, open, childId, { x: x + size / 2, y: at + size }, at + size + ROW_GAP, size, nameW, draft);
    right = Math.max(right, name.x + name.w + (fold === null ? 0 : FINGER + 4), under.right);
    at = under.y;
  }
  return { y: at, right };
}

export function layOut(tree: OrgTree, open: ReadonlySet<string>, phone: boolean): OrgLayout {
  const root: OrgPlace | undefined = [...tree.values()][0];
  const draft: Draft = { boxes: new Map(), lines: [], order: [] };
  if (root === undefined) return { ...draft, w: 0, h: 0 };
  draft.order.push(root.id);
  if (phone) {
    draft.boxes.set(root.id, { id: root.id, depth: 0, disc: { x: PAD, y: PAD, w: DEEP, h: DEEP }, name: { x: PAD + DEEP + 10, y: PAD, w: NAME_W, h: DEEP }, fold: null });
    const end: { y: number; right: number } = column(tree, open, root.id, { x: PAD + DEEP / 2, y: PAD + DEEP }, PAD + DEEP + 12, 48, PHONE_NAME_W, draft);
    return { ...draft, w: Math.max(end.right, PAD + DEEP + NAME_W) + PAD, h: end.y + PAD };
  }
  const topY: number = PAD + ROOT + 80;
  const tops: { id: string; line: number }[] = [];
  let x: number = PAD;
  let h: number = topY;
  for (const id of root.children) {
    const place: OrgPlace | undefined = tree.get(id);
    if (place === undefined) continue;
    const disc: Rect = { x: x + (NAME_W - TOP) / 2, y: topY, w: TOP, h: TOP };
    const name: Rect = { x, y: topY + TOP + 4, w: NAME_W, h: 40 };
    const middle: number = disc.x + TOP / 2;
    const fold: Rect | null = place.children.length === 0 ? null : { x: middle - 28, y: name.y + name.h, w: 56, h: FINGER };
    draft.boxes.set(id, { id, depth: 1, disc, name, fold });
    draft.order.push(id);
    tops.push({ id, line: middle });
    const foot: number = fold === null ? name.y + name.h : fold.y + fold.h;
    const under: { y: number; right: number } = column(tree, open, id, { x: middle, y: foot }, foot + 12, DEEP, NAME_W, draft);
    h = Math.max(h, under.y, foot);
    x = Math.max(x + NAME_W, under.right) + COLUMN_GAP;
  }
  const w: number = Math.max(x - COLUMN_GAP, PAD + NAME_W * 2) + PAD;
  const middle: number = tops.length === 0 ? w / 2 : (tops[0].line + tops[tops.length - 1].line) / 2;
  draft.boxes.set(root.id, { id: root.id, depth: 0, disc: { x: middle - ROOT / 2, y: PAD, w: ROOT, h: ROOT }, name: { x: middle + ROOT / 2 + 12, y: PAD, w: NAME_W, h: ROOT }, fold: null });
  const bar: number = PAD + ROOT + 40;
  tops.forEach(({ id, line }: { id: string; line: number }): void => {
    const turn: number = Math.min(10, Math.abs(line - middle));
    const way: number = Math.sign(line - middle);
    draft.lines.push({ from: root.id, to: id, d: `M${middle} ${PAD + ROOT}V${bar - turn}Q${middle} ${bar} ${middle + way * turn} ${bar}H${line - way * turn}Q${line} ${bar} ${line} ${bar + turn}V${topY}` });
  });
  return { ...draft, w, h: h + PAD };
}

/** What of a place's row must stay readable: its circle and its name together. */
export const boundsOf = (box: OrgBox): Rect => { const x: number = Math.min(box.disc.x, box.name.x); const y: number = Math.min(box.disc.y, box.name.y); return { x, y, w: Math.max(box.disc.x + box.disc.w, box.name.x + box.name.w) - x, h: Math.max(box.disc.y + box.disc.h, box.name.y + box.name.h) - y }; };

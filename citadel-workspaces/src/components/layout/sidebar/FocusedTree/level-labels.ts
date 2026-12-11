/**
 * The words the focused tree puts next to a node, all read from the live schema.
 *
 * The default template calls every level below the workspace a "Space", and admins rename
 * levels; every label here comes from `getEntityMetadata` for the types the
 * server says a node holds (`allowed_child_types`) or the types its children
 * actually have. Nothing branches on a type's name, and levels that share a
 * name are said once.
 */
import { getEntityMetadata, type EntityTypeMetadata, type NodeEntityType } from '@/lib/entity-type-registry';
import { midSentence } from '@/lib/level-text';
import type { DomainNode } from '../tree-node-types';

/** The one name all of `types` go by; null when they go by several, or there are none. */
function sharedName(types: readonly (NodeEntityType | string)[]): EntityTypeMetadata | null {
  const named: Map<string, EntityTypeMetadata> = new Map(types.map((type: NodeEntityType | string): [string, EntityTypeMetadata] => {
    const meta: EntityTypeMetadata = getEntityMetadata(type);
    return [meta.label, meta];
  }));
  return named.size === 1 ? [...named.values()][0] : null;
}

/** The names of the levels `node` may hold, in schema order, each once; empty when it may hold none. */
export function childTypeLabels(node: DomainNode): string[] {
  return [...new Set((node.allowed_child_types ?? []).map((type: string): string => getEntityMetadata(type).label))];
}

/** "Add space", "Add team or desk"; null when nothing may be added inside `node`. */
export function addChildLabel(node: DomainNode): string | null {
  const labels: string[] = childTypeLabels(node).map(midSentence);
  return labels.length === 0 ? null : `Add ${labels.join(' or ')}`;
}

const counted = (count: number, meta: EntityTypeMetadata): string =>
  `${count} ${midSentence(count === 1 ? meta.label : meta.pluralLabel)}`;

/** "2 spaces", "1 space"; a bare count when the children go by several names. */
export function childCountLabel(children: readonly DomainNode[]): string {
  const meta: EntityTypeMetadata | null = sharedName(children.map((c: DomainNode) => c.entity_type));
  return meta ? counted(children.length, meta) : String(children.length);
}

/** As `childCountLabel`, for a sentence, where a bare count says nothing: several names are all spaces. */
export function countedLevels(nodes: readonly DomainNode[]): string {
  return sharedName(nodes.map((n: DomainNode) => n.entity_type)) ? childCountLabel(nodes) : `${nodes.length} spaces`;
}

/** What one of these levels is called: the types' shared name, or "Space" when they have none. */
export function singularLevelLabel(types: readonly (NodeEntityType | string)[]): string {
  return sharedName(types)?.label ?? 'Space';
}

/** A heading over levels of these types: the plural they share, or "Spaces" for several. */
export function pluralLevelLabel(types: readonly (NodeEntityType | string)[]): string {
  return sharedName(types)?.pluralLabel ?? 'Spaces';
}

/** A node's own level, by the schema's name for it: "Workspace", "Space", or whatever an admin chose. */
export function levelLabel(node: DomainNode): string {
  return getEntityMetadata(node.entity_type).label;
}

/** The root's caption: its own level's label, e.g. "Workspace". */
export function rootLabel(root: DomainNode): string {
  return levelLabel(root);
}

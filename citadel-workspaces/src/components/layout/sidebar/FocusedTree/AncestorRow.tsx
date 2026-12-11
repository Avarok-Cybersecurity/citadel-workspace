/**
 * A row of the ancestor stack: the path from the workspace to the selected
 * node's parent, stepping in so each reads as inside the one above it, by a
 * little (PATH_INDENT), so a level-10 name is as wide as a level-2 one. The first
 * row is the workspace itself, a little taller; the box round them all
 * (StackBox) says they are the way here and not peers of a space.
 */
import { MoreHorizontal } from 'lucide-react';
import { forwardRef, type ForwardedRef, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import { motion, type MotionValue } from 'framer-motion';
import { cn } from '@/lib/utils';
import { nodeIcon } from '@/lib/citadel-apps/node-icon';
import type { DomainNode } from '../tree-node-types';
import { ITEM_CLASS, useRowItem, useFadeOut, useLeaving } from './tree-motion';
import { TreeRow } from './TreeRow';

/** A row of the path: as quiet as the box round it. */
const PATH_ROW: string = 'h-auto gap-[8px] rounded-[8px] py-0 pr-[8px] text-base leading-[1.35] transition-colors hover:bg-foreground/5 hover:text-foreground [&>svg]:!size-[18px] [&>svg]:text-muted-foreground';

/** Into the box, one step for the first level and a little for each after it. */
const PATH_INDENT: { root: number; first: number; step: number } = { root: 9, first: 25, step: 6 };
const indentOf = (level: number): number => (level === 1 ? PATH_INDENT.root : PATH_INDENT.first + PATH_INDENT.step * (level - 2));

interface AncestorRowProps {
  node: DomainNode;
  /** True depth, 1 for the root. */
  level: number;
  /** The ancestor above this one; null for the root. */
  parentId: string | null;
  /** The last ancestor -- the selected node's parent -- shows what it holds. */
  childCountLabel: string | null;
  isMobile: boolean;
  onSelect: (nodeId: string) => void;
}

export const AncestorRow: ForwardRefExoticComponent<AncestorRowProps & RefAttributes<HTMLLIElement>> = forwardRef<HTMLLIElement, AncestorRowProps>(function AncestorRow({ node, level, parentId, childCountLabel, isMobile, onSelect }: AncestorRowProps, ref: ForwardedRef<HTMLLIElement>): JSX.Element {
  const Icon: ReturnType<typeof nodeIcon> = nodeIcon(node);
  const isRoot: boolean = level === 1;
  const leaving: boolean = useLeaving();
  const fade: MotionValue<number> = useFadeOut();
  return (
    <motion.li ref={ref} {...useRowItem()} style={{ opacity: fade }} role="none" className={cn(ITEM_CLASS, leaving && 'pointer-events-none')}>
      <TreeRow
        motionId={node.id}
        info={{ kind: 'ancestor', nodeId: node.id, parentId, selected: false, expandable: true, expanded: true }}
        level={level}
        leaving={leaving}
        expanded={true}
        testId={`tree-node-${node.id}`}
        title={node.name}
        onActivate={() => onSelect(node.id)}
        className={cn(
          PATH_ROW,
          isRoot ? cn('text-foreground', isMobile ? 'min-h-[44px]' : 'min-h-[34px]') : cn('text-muted-foreground', isMobile ? 'min-h-[44px]' : 'min-h-[30px]'),
        )}
        style={{ paddingLeft: indentOf(level) }}
      >
        <Icon aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        {childCountLabel !== null && !isRoot && <span className="shrink-0 text-xs text-muted-foreground">{childCountLabel}</span>}
      </TreeRow>
    </motion.li>
  );
});

interface MoreAncestorsRowProps {
  hidden: DomainNode[];
  /** Depth of the first hidden ancestor, for the indent. */
  level: number;
  isMobile: boolean;
  onExpand: () => void;
}

/** The folded middle of a deep stack; pressing it shows every ancestor. */
export const MoreAncestorsRow: ForwardRefExoticComponent<MoreAncestorsRowProps & RefAttributes<HTMLLIElement>> = forwardRef<HTMLLIElement, MoreAncestorsRowProps>(function MoreAncestorsRow({ hidden, level, isMobile, onExpand }: MoreAncestorsRowProps, ref: ForwardedRef<HTMLLIElement>): JSX.Element {
  const leaving: boolean = useLeaving();
  const fade: MotionValue<number> = useFadeOut();
  return (
    <motion.li ref={ref} {...useRowItem()} style={{ opacity: fade }} role="none" className={cn(ITEM_CLASS, leaving && 'pointer-events-none')}>
      <TreeRow
        motionId="tree-more-ancestors"
        // Activating it reveals this row's first hidden ancestor, and the keyboard lands there.
        info={{ kind: 'ancestor', nodeId: hidden[0].id, parentId: null, selected: false, expandable: false, expanded: false }}
        level={level}
        leaving={leaving}
        testId="tree-more-ancestors"
        title={`Show ${hidden.length} more levels: ${hidden.map((n: DomainNode): string => n.name).join(', ')}`}
        onActivate={onExpand}
        className={cn(PATH_ROW, 'text-muted-foreground', isMobile ? 'min-h-[44px]' : 'min-h-[30px]')}
        style={{ paddingLeft: indentOf(level) }}
      >
        <MoreHorizontal aria-hidden="true" />
        <span>{hidden.length} more</span>
      </TreeRow>
    </motion.li>
  );
});

/**
 * A row of the sibling list, at full width whatever its depth: the selected
 * node or one of its peers, with the selected node's children (or a peeked
 * peer's) unfolded beneath it.
 *
 * The peek chevron and the ⋯ menu are real <button>s on the row, which is a
 * treeitem div rather than a button -- see TreeRow for why that is the one
 * arrangement both ARIA and axe accept.
 */
import { ChevronDown, ChevronRight, Star } from 'lucide-react';
import { forwardRef, type ForwardedRef, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import { motion, type MotionValue } from 'framer-motion';
import { cn } from '@/lib/utils';
import { nodeIcon } from '@/lib/citadel-apps/node-icon';
import { rowClass } from '../selected-row';
import { ACTIONS_BOX, ACTIONS_PLACE, QUIET_CONTROL, ROOM_FOR_ACTIONS, ROW_HEIGHT } from '../sidebar-row-layout';
import { useSpaceOnScreen } from '../space-on-screen';
import type { DomainNode } from '../tree-node-types';
import type { ChildIndex } from '../focused-view';
import { ITEM_CLASS, PresenceScope, useRowItem, useFadeOut, useLeaving } from './tree-motion';
import { Unfold } from './tree-boxes';
import { NodeActionsMenu, type NodeActions } from './NodeActionsMenu';
import { ChildList } from './ChildRows';
import { childCountLabel, levelLabel } from './level-labels';
import { TreeRow } from './TreeRow';
import { midSentence } from '@/lib/level-text';

/** What the row holds. With a mouse the ⋮ is drawn over it while the row is pointed at, so it steps aside. */
const COUNT: string = 'shrink-0 text-xs text-muted-foreground font-normal transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 coarse:!opacity-100';

interface SiblingRowProps {
  node: DomainNode;
  level: number;
  /** The selected node's parent; null when this is the workspace root. */
  parentId: string | null;
  isSelected: boolean;
  index: ChildIndex;
  isPeek: boolean;
  isMobile: boolean;
  /** "Add Room" for this node's Add row; null hides it. */
  addLabel: string | null;
  actions: NodeActions;
  onSelect: (nodeId: string) => void;
  onTogglePeek: (nodeId: string) => void;
  onAdd: (parentId: string) => void;
}

export const SiblingRow: ForwardRefExoticComponent<SiblingRowProps & RefAttributes<HTMLLIElement>> = forwardRef<HTMLLIElement, SiblingRowProps>(function SiblingRow({
  node, level, parentId, isSelected, index, isPeek, isMobile, addLabel, actions, onSelect, onTogglePeek, onAdd,
}: SiblingRowProps, ref: ForwardedRef<HTMLLIElement>): JSX.Element {
  const children: DomainNode[] = index.get(node.id) ?? [];
  const hasChildren: boolean = children.length > 0;
  const unfolded: boolean = isSelected || isPeek;
  // The tree's place is this row; it is marked as where you are only while a space is the page on screen.
  const marked: boolean = useSpaceOnScreen() && isSelected;
  const canPeek: boolean = hasChildren && !isSelected;
  const Icon: ReturnType<typeof nodeIcon> = nodeIcon(node);
  const leaving: boolean = useLeaving();
  const fade: MotionValue<number> = useFadeOut();

  return (
    <motion.li ref={ref} {...useRowItem()} style={{ opacity: fade }} role="none" className={cn(ITEM_CLASS, leaving && 'pointer-events-none')}>
      <TreeRow
        motionId={node.id}
        info={{ kind: 'sibling', nodeId: node.id, parentId, selected: marked, expandable: hasChildren, expanded: unfolded && hasChildren }}
        level={level}
        leaving={leaving}
        expanded={hasChildren || isSelected ? unfolded : undefined}
        isActive={marked}
        testId={`tree-node-${node.id}`}
        title={node.name}
        onActivate={() => onSelect(node.id)}
        className={cn(
          'group',
          rowClass(marked),
          // The tint and the text cross-fade as the selection moves between peers.
          'duration-150',
          ROW_HEIGHT,
          ROOM_FOR_ACTIONS,
          // A finger has no hover, so both buttons are drawn for it.
          canPeek && 'coarse:pr-[88px]',
        )}
      >
        <Icon className="!size-[18px]" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{node.name}</span>
            {node.is_default && (
              <Star
                className="h-3 w-3 shrink-0 fill-warning text-warning-emphasis"
                aria-label={`Default ${midSentence(levelLabel(node))}`}
              />
            )}
          </span>
        </span>
        {hasChildren && !unfolded && <span className={COUNT}>{childCountLabel(children)}</span>}
        {!leaving && (
          <div className={cn(ACTIONS_PLACE, 'flex items-center')}>
            {canPeek && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onTogglePeek(node.id); }}
                aria-label={isPeek ? `Collapse ${node.name}` : `Expand ${node.name}`}
                aria-expanded={isPeek}
                data-testid={`tree-node-toggle-${node.id}`}
                className={cn(QUIET_CONTROL, ACTIONS_BOX, 'order-last coarse:order-none')}
              >
                {isPeek ? <ChevronDown className="h-[15px] w-[15px]" aria-hidden="true" /> : <ChevronRight className="h-[15px] w-[15px]" aria-hidden="true" />}
              </button>
            )}
            <NodeActionsMenu node={node} shown="on-hover" {...actions} />
          </div>
        )}
      </TreeRow>
      <PresenceScope>
        <Unfold open={unfolded && (hasChildren || addLabel !== null)} id={`${node.id}:children`}>
          <ChildList
            parent={node}
            items={children}
            index={index}
            level={level + 1}
            isPeek={!isSelected}
            isMobile={isMobile}
            addLabel={addLabel}
            onSelect={onSelect}
            onAdd={onAdd}
          />
        </Unfold>
      </PresenceScope>
    </motion.li>
  );
});

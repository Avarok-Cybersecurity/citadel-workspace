/**
 * A node's ⋯ menu: Edit, Admin Settings, Add space, New document, New app page…, Move…, Share…, Set as Default, Delete.
 *
 * Lifted verbatim out of the recursive TreeNodeItem when the sidebar became a
 * focused tree, so the items, their order and their testids are the ones every
 * spec already addresses. An item whose handler is absent is not offered; the
 * synthetic workspace root passes only Admin Settings and Add.
 */
import {
  Plus,
  MoreVertical,
  Settings,
  Star,
  FolderInput,
  Share2,
  FileText,
  Blocks,
} from 'lucide-react';
import { documentPlacement, type DocumentPlacement } from '@/components/documents/document-placement';
import { midSentence } from '@/lib/level-text';
import { addChildLabel, levelLabel } from './level-labels';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ACTIONS_BOX, HEADING_CONTROL, QUIET_CONTROL } from '../sidebar-row-layout';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { DomainNode } from '../tree-node-types';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { useShareLauncher, type ShareLauncher } from '@/components/share/use-share-launcher';

export interface NodeActions {
  onNodeEdit?: (node: DomainNode) => void;
  onNodeDelete?: (node: DomainNode) => void;
  onNodeCreate?: (parentId: string) => void;
  onAdminSettings?: (node: DomainNode) => void;
  onSetDefault?: (node: DomainNode) => void;
  onMoveNode?: (node: DomainNode) => void;
  /** Open "New document" under this node. */
  onNewDocument?: (parentId: string) => void;
  /** Open "New app page" under this node: a child whose page is an installed app. */
  onNewAppPage?: (parentId: string) => void;
}

interface NodeActionsMenuProps extends NodeActions {
  node: DomainNode;
  /** On a row the trigger waits for the pointer (where there is one); beside a heading it is always drawn. */
  shown: 'on-hover' | 'always';
}

export function NodeActionsMenu({
  node,
  shown,
  onNodeEdit,
  onNodeDelete,
  onNodeCreate,
  onAdminSettings,
  onSetDefault,
  onMoveNode,
  onNewDocument,
  onNewAppPage,
}: NodeActionsMenuProps): JSX.Element {
  const level: string = midSentence(levelLabel(node));
  const addLabel: string | null = addChildLabel(node);
  const placement: DocumentPlacement = documentPlacement(node.allowed_child_types ?? [], node.name);
  // Every real node can be shared; the synthetic root is the workspace itself.
  const share: ShareLauncher = useShareLauncher();
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={shown === 'on-hover' ? cn(QUIET_CONTROL, ACTIONS_BOX, 'reveal-on-hover data-[state=open]:opacity-100') : HEADING_CONTROL}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Actions for ${node.name}`}
            data-testid={`tree-node-menu-${node.id}`}
          >
            <MoreVertical className="!size-[16px]" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8}>
          {onNodeEdit && (
            <DropdownMenuItem
              onClick={() => onNodeEdit(node)}
              data-testid={`edit-node-${node.id}`}
            >
              Edit {level}
            </DropdownMenuItem>
          )}
          {onAdminSettings && (
            <DropdownMenuItem
              onClick={() => onAdminSettings(node)}
              data-testid={`admin-settings-node-${node.id}`}
            >
              <Settings className="h-4 w-4 mr-2" />
              Admin settings
            </DropdownMenuItem>
          )}
          {onNodeCreate && addLabel !== null && (
            <DropdownMenuItem
              onClick={() => onNodeCreate(node.id)}
              data-testid={`create-child-${node.id}`}
            >
              <Plus className="h-4 w-4 mr-2" />
              {addLabel}
            </DropdownMenuItem>
          )}
          {onNewDocument && (
            <DropdownMenuItem
              disabled={placement.kind === 'blocked'}
              onClick={() => onNewDocument(node.id)}
              data-testid={`new-document-${node.id}`}
            >
              <FileText className="h-4 w-4 mr-2" aria-hidden="true" />
              {placement.kind === 'blocked' ? `New document: ${placement.reason}` : 'New document'}
            </DropdownMenuItem>
          )}
          {onNewAppPage && (
            <DropdownMenuItem
              disabled={placement.kind === 'blocked'}
              onClick={() => onNewAppPage(node.id)}
              data-testid={`new-app-page-${node.id}`}
            >
              <Blocks className="h-4 w-4 mr-2" aria-hidden="true" />
              {placement.kind === 'blocked' ? `New app page: ${placement.reason}` : 'New app page…'}
            </DropdownMenuItem>
          )}
          {onMoveNode && (
            <DropdownMenuItem
              onClick={() => onMoveNode(node)}
              data-testid={`move-node-${node.id}`}
            >
              <FolderInput className="h-4 w-4 mr-2" />
              Move…
            </DropdownMenuItem>
          )}
          {node.id !== WORKSPACE_ROOT_ID && (
            <DropdownMenuItem
              onClick={() => share.open({ kind: 'node', nodeId: node.id, name: node.name })}
              data-testid={`share-node-${node.id}`}
            >
              <Share2 className="h-4 w-4 mr-2" />
              Share…
            </DropdownMenuItem>
          )}
          {onSetDefault && !node.is_default && (
            <DropdownMenuItem
              onClick={() => onSetDefault(node)}
              className="text-warning-emphasis hover:text-warning-emphasis"
              data-testid={`set-default-node-${node.id}`}
            >
              <Star className="h-4 w-4 mr-2" />
              Set as default
            </DropdownMenuItem>
          )}
          {onNodeDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => onNodeDelete(node)}
                className="text-destructive-emphasis hover:text-destructive-emphasis hover:bg-destructive/15"
                data-testid={`delete-node-${node.id}`}
              >
                Delete {level}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {share.dialog}
    </>
  );
}

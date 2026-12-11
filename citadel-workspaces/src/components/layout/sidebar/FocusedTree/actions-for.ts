/**
 * What a node's ⋯ menu may do, for one reader: nothing that adds when adding would be refused, and
 * for a workspace that is not a stored node only what a workspace has (Admin Settings and adding).
 * One rule for the rows of the tree and for the workspace's own menu beside "Spaces" on Home.
 */
import type { DomainNode } from '../tree-node-types';
import type { NodeActions } from './NodeActionsMenu';

export interface ActionsContext {
  root: DomainNode;
  /** The server sent the workspace as a node, so it can be edited, moved into and so on like one. */
  isStoredRoot: boolean;
  actions: NodeActions;
  /** False when creating would be refused. */
  canAdd: boolean;
}

export function nodeActionsFor(node: DomainNode, { root, isStoredRoot, actions, canAdd }: ActionsContext): NodeActions {
  const withAdd: NodeActions = {
    ...actions,
    onNodeCreate: canAdd ? actions.onNodeCreate : undefined,
    onNewDocument: canAdd ? actions.onNewDocument : undefined,
    onNewAppPage: canAdd ? actions.onNewAppPage : undefined,
  };
  if (node.id !== root.id || isStoredRoot) return withAdd;
  return { onAdminSettings: withAdd.onAdminSettings, onNodeCreate: withAdd.onNodeCreate, onNewDocument: withAdd.onNewDocument, onNewAppPage: withAdd.onNewAppPage };
}

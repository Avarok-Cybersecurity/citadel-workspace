/**
 * Asks to install as people read them, and where a member may ask for an app. Pure.
 *
 * `ASK_NOTE_CHARS` is the kernel's `MAX_ASK_NOTE_CHARS` (citadel-workspace-types apps_social.rs);
 * a test reads it there. A member asks for themselves, the workspace, or the space they are in;
 * never for chosen people (the kernel refuses it), and a chat's apps are added in the chat.
 */
import type { AskState, InstallScope, ScopeKind } from 'citadel-workspace-client-ts';
import { installScopeOf } from './scope-options';

export const ASK_NOTE_CHARS: number = 500;

/** The place one can ask for, in the order offered. */
const ASKABLE: readonly ScopeKind[] = ['node', 'node_tree', 'workspace', 'self'];

/** The scopes `me` may ask for an app supporting `scopes` from `nodeId`. */
export function askableScopes(scopes: readonly ScopeKind[], me: string, nodeId: string | null): InstallScope[] {
  return ASKABLE.filter((k: ScopeKind): boolean => scopes.includes(k))
    .map((k: ScopeKind): InstallScope | null => installScopeOf(k, me, nodeId, [], null))
    .filter((s: InstallScope | null): s is InstallScope => s !== null);
}

export const scopeKey = (scope: InstallScope): string => JSON.stringify(scope);

/** "Waiting for an answer", or who answered and how. */
export function askStateLine(state: AskState): string {
  if (state === 'Open') return 'Waiting for an answer';
  return 'Approved' in state ? `Approved by ${state.Approved.by}` : `Declined by ${state.Declined.by}`;
}

/** What an ask names that this version cannot describe. */
export const UNKNOWN_CAPABILITY: string = 'a permission this version doesn’t know';

/** Where an ask wants the app, without naming a space (for places that do not know the tree). */
export function askPlace(scope: InstallScope): string {
  if (scope === 'Workspace') return 'everyone in this workspace';
  if ('SelfOnly' in scope) return 'themselves';
  if ('Node' in scope) return 'a space';
  if ('NodeTree' in scope) return 'a space and the spaces in it';
  if ('Users' in scope) return 'chosen people';
  return 'a chat';
}

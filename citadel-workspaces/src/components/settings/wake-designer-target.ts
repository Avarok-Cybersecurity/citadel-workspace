/**
 * Whom the notification designer designs for, from the workspace as loaded in this tab: the
 * server by its canonical name (`Workspace.accepted_domains[0]`) and the account by its id
 * there, the two a wake notice names, so the worker finds the rules kept under them.
 */
import type { WorkspaceState } from '@/contexts/WorkspaceContext';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { WakePerson } from './WakeSenderRules';

export type WakeDesignerTarget =
  | { kind: 'not-loaded' }
  /** A server with no identity signs no wakes. */
  | { kind: 'unsigned' }
  | { kind: 'ready'; server: string; account: string; people: WakePerson[] };

/** `tabUsername`: who is signed in on this tab; the loaded user counts only when it is them. */
export function wakeDesignerTarget(state: Pick<WorkspaceState, 'workspace' | 'currentUser' | 'members'>, tabUsername: string | undefined): WakeDesignerTarget {
  const self: WorkspaceState['currentUser'] = state.currentUser !== undefined && tabUsername !== undefined && state.currentUser.username === tabUsername ? state.currentUser : undefined;
  if (state.workspace === undefined || self === undefined) return { kind: 'not-loaded' };
  const server: string | undefined = state.workspace.acceptedDomains[0];
  if (server === undefined) return { kind: 'unsigned' };
  const people: WakePerson[] = Object.values(state.members)
    .filter((m: WorkspaceMember) => !m.banned && m.id !== self.id)
    .map((m: WorkspaceMember) => ({ id: m.id, name: m.displayName || m.username }))
    .sort((a: WakePerson, b: WakePerson) => a.name.localeCompare(b.name));
  return { kind: 'ready', server, account: self.id, people };
}

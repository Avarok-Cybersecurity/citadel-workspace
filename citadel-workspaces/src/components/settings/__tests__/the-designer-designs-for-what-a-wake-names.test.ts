// @vitest-environment node
/**
 * The designer keeps rules under what a wake notice names (wake-designer-target.ts): the
 * server's canonical name, first of `Workspace.accepted_domains`, and this tab's account id.
 */
import { describe, expect, it } from 'vitest';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { WorkspaceState } from '@/contexts/WorkspaceContext';
import { wakeDesignerTarget } from '../wake-designer-target';

const member = (id: string, displayName: string, banned: boolean = false): WorkspaceMember =>
  ({ id, username: id, displayName, isOnline: null, banned, createdAt: 0, updatedAt: 0 });
const members: Record<string, WorkspaceMember> = {
  bob: member('bob', 'Bob'), carol: member('carol', 'Carol'), alice: member('alice', 'Alice'), mallory: member('mallory', 'Mallory', true),
};
const workspace = (acceptedDomains: string[]): { id: string; name: string; acceptedDomains: string[] } => ({ id: 'w', name: 'Acme', acceptedDomains });
const bob: NonNullable<WorkspaceState['currentUser']> = { id: 'bob', username: 'bob', name: 'Bob' };

describe('whom the designer designs for', () => {
  it('is the canonical server and this tab\'s account, with the others who could wake it', () => {
    expect(wakeDesignerTarget({ workspace: workspace(['acme.example', 'old.example']), currentUser: bob, members }, 'bob')).toEqual({
      kind: 'ready', server: 'acme.example', account: 'bob',
      people: [{ id: 'alice', name: 'Alice' }, { id: 'carol', name: 'Carol' }],
    });
  });

  it('is nobody yet when the loaded user is not this tab\'s', () => {
    expect(wakeDesignerTarget({ workspace: workspace(['acme.example']), currentUser: bob, members }, 'carol')).toEqual({ kind: 'not-loaded' });
    expect(wakeDesignerTarget({ workspace: undefined, currentUser: bob, members }, 'bob')).toEqual({ kind: 'not-loaded' });
  });

  it('is nothing to design on a server that signs no wakes', () => {
    expect(wakeDesignerTarget({ workspace: workspace([]), currentUser: bob, members }, 'bob')).toEqual({ kind: 'unsigned' });
  });
});

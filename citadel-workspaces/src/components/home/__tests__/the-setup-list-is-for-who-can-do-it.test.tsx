/**
 * Home's top over the workspace as it is: a setup step is listed only on a known yes to the
 * permission its action needs, nothing is drawn until the tree and the roster have answered, and
 * each step asks its owner (the sidebar's dialogs, or the page's own editor).
 *
 * Real: HomeTop, the setup rules and the request store. Doubles: the permission answers and the
 * unread stores, which are the agent's to give, and the Calendar's read, which HomeTop is handed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WorkspaceState } from '@/contexts/WorkspaceContext';
import type { DomainMembers } from '@/hooks/use-domain-members';
import type { TreeSchema } from 'citadel-workspace-client-ts';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { setupRequest } from '@/lib/home/setup-requests';
import type { SetupHidden } from '../use-setup-hidden';

const granted: Set<string> = new Set();
const workspace: { state: Partial<WorkspaceState> } = { state: {} };
vi.mock('@/hooks/use-permission', () => ({ usePermission: (_domain: string, permission: string): unknown => ({ allowed: granted.has(permission), loading: false, reason: null, unanswered: false, answered: true }) }));
vi.mock('@/contexts/WorkspaceContext', () => ({ useWorkspace: (): unknown => ({ state: workspace.state }) }));
vi.mock('../use-catch-up', () => ({ useUnread: (): unknown => ({ chats: [], groups: [] }), useCatchUpOpener: (): (() => void) => vi.fn() }));

const { HomeTop } = await import('../HomeTop');

const SCHEMA: TreeSchema = { rules: [{ parent_type: 'Workspace', allowed_child_types: ['Space'] }], entity_type_configs: [] } as unknown as TreeSchema;
const roster = (count: number, more: Partial<DomainMembers> = {}): DomainMembers => ({ members: Array.from({ length: count }, (_v: unknown, i: number) => ({ username: `m${i}` }) as WorkspaceMember), isLoadingMembers: false, membersUnavailable: false, membersHidden: false, reloadMembers: (): void => {}, ...more });
const state = (more: Partial<WorkspaceState> = {}): Partial<WorkspaceState> => ({ nodes: {}, members: {}, treeSchema: SCHEMA, loading: { workspace: false, members: false, nodes: false }, workspace: { id: 'w', name: 'Tidewater Labs' } as WorkspaceState['workspace'], currentUser: { id: 'mara', username: 'mara', name: 'Mara Lindqvist' }, ...more });
const noEvents = (): null => null;
const steps = (): string[] => screen.queryAllByTestId(/^setup-step-/).map((s: HTMLElement) => `${s.dataset.testid?.slice('setup-step-'.length)}:${s.dataset.done}`);

// Test default (PCND): a list this person has not hidden, which every case but the hiding ones is about.
const SHOWN: SetupHidden = { hidden: false, hide: (): void => {} };
function home(members: DomainMembers, page: { canEdit: boolean; written: boolean; startEditing?: () => void }, setup: SetupHidden = SHOWN): void {
  render(<HomeTop page={{ canEdit: page.canEdit, written: page.written, startEditing: page.startEditing ?? vi.fn(), roster: members }} today={noEvents} setup={setup} />);
}

describe("a new workspace's setup list", () => {
  afterEach((): void => { granted.clear(); setupRequest.set(null); });

  it('lists every step for someone who may do them all', () => {
    workspace.state = state();
    ['EditTreeStructure', 'AddUsers'].forEach((p: string) => granted.add(p));
    home(roster(1), { canEdit: true, written: false });
    expect(steps()).toEqual(['name:true', 'space:false', 'invite:false', 'home:false']);
  });

  it('is not drawn for a member who may do none of it (control: one grant brings its one step)', () => {
    workspace.state = state();
    home(roster(1), { canEdit: false, written: false });
    expect(screen.queryByTestId('home-top')).toBeNull();
    granted.add('AddUsers');
    home(roster(1), { canEdit: false, written: false });
    expect(steps()).toEqual(['name:true', 'invite:false']);
  });

  it('draws nothing until the tree and the roster have answered', () => {
    ['EditTreeStructure', 'AddUsers'].forEach((p: string) => granted.add(p));
    workspace.state = state({ loading: { workspace: false, members: false, nodes: true } });
    home(roster(1), { canEdit: true, written: false });
    expect(screen.queryByTestId('home-top')).toBeNull();
    workspace.state = state();
    home(roster(0, { isLoadingMembers: true }), { canEdit: true, written: false });
    expect(screen.queryByTestId('home-top')).toBeNull();
  });

  it('does not offer to invite when the roster could not be read: one member would be a guess', () => {
    workspace.state = state();
    granted.add('AddUsers');
    home(roster(0, { membersUnavailable: true }), { canEdit: true, written: false });
    expect(steps()).toEqual(['name:true', 'home:false']);
  });

  it('asks the owner of each step: the sidebar for a space, the page itself for its words', () => {
    workspace.state = state();
    granted.add('EditTreeStructure');
    const startEditing: () => void = vi.fn();
    home(roster(1), { canEdit: true, written: false, startEditing });
    fireEvent.click(screen.getByTestId('setup-step-space'));
    expect(setupRequest.get()).toBe('space');
    fireEvent.click(screen.getByTestId('setup-step-home'));
    expect(startEditing).toHaveBeenCalledTimes(1);
  });

  it('is not drawn for a workspace in use, though its home page was never rewritten', () => {
    workspace.state = state({ nodes: { eng: { id: 'eng', parent_id: null, name: 'Engineering' } } as unknown as WorkspaceState['nodes'] });
    ['EditTreeStructure', 'AddUsers'].forEach((p: string) => granted.add(p));
    home(roster(12), { canEdit: true, written: false });
    expect(screen.queryByTestId('home-setup')).toBeNull();
  });

  it('is hidden for good by its own button, and is not drawn before the choice has been read', () => {
    workspace.state = state();
    ['EditTreeStructure', 'AddUsers'].forEach((p: string) => granted.add(p));
    const hide: () => void = vi.fn();
    home(roster(1), { canEdit: true, written: false }, { hidden: false, hide });
    fireEvent.click(screen.getByRole('button', { name: 'Hide this list' }));
    expect(hide).toHaveBeenCalledTimes(1);
    cleanup();
    home(roster(1), { canEdit: true, written: false }, { hidden: true, hide });
    expect(screen.queryByTestId('home-setup')).toBeNull();
    cleanup();
    home(roster(1), { canEdit: true, written: false }, { hidden: null, hide });
    expect(screen.queryByTestId('home-setup')).toBeNull();
  });
});

/**
 * Members and roles is one section with three views: People, Roles, Invitations. The view is in
 * the address, so a link can open one; "Invite people" is the one filled button, and leads to
 * Invitations, where the link and adding someone by username are.
 *
 * MOCKS, and why: the three views' own contents (the roster, the role table, the workspace's
 * address), each asked of the server and each with a suite of its own; and the AddUsers answer.
 * The section, its views and its address are production code.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('../PeopleView', () => ({ PeopleView: (): JSX.Element => <div data-testid="people">people</div> }));
vi.mock('@/components/permissions/PermissionManager', () => ({ PermissionManager: (): JSX.Element => <div data-testid="roles">roles</div> }));
vi.mock('@/components/workspace/InvitePanel', () => ({ INVITE_HOW: 'How an invite works.', InvitePanel: (): JSX.Element => <div data-testid="invite">invite</div> }));
vi.mock('@/components/member/MemberManagementModal', () => ({ MemberManagementModal: ({ isOpen }: { isOpen: boolean }): JSX.Element | null => (isOpen ? <div role="dialog" aria-label="Add member" /> : null) }));
const addUsers: { allowed: boolean } = { allowed: true };
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): { allowed: boolean; loading: boolean; unanswered: boolean; answered: boolean; reason: string | null } => ({ allowed: addUsers.allowed, loading: false, unanswered: false, answered: true, reason: addUsers.allowed ? null : 'You cannot add members here.' }),
}));

const { MembersAndRoles } = await import('../MembersAndRoles');

function Where(): JSX.Element {
  const { search } = useLocation();
  return <output data-testid="where">{search}</output>;
}
function open(at: string): void {
  render(<MemoryRouter initialEntries={[at]}><MembersAndRoles /><Where /></MemoryRouter>);
}
const pressed = (): string[] => within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').filter((b: HTMLElement): boolean => b.getAttribute('aria-pressed') === 'true').map((b: HTMLElement): string => b.textContent ?? '');

afterEach((): void => { cleanup(); addUsers.allowed = true; });

describe('Members and roles', () => {
  it('opens on People, with Roles and Invitations beside it', () => {
    open('/settings/members');
    expect(within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((b: HTMLElement): string => b.textContent ?? '')).toEqual(['People', 'Roles', 'Invitations']);
    expect(pressed()).toEqual(['People']);
    expect(screen.getByTestId('people')).toBeInTheDocument();
  });

  it('shows the roles in place, and keeps the view in the address', async () => {
    open('/settings/members');
    await userEvent.click(screen.getByRole('button', { name: 'Roles' }));
    expect(pressed()).toEqual(['Roles']);
    expect(screen.getByTestId('roles')).toBeInTheDocument();
    expect(screen.queryByTestId('people')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('?view=roles');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the view an address names', () => {
    open('/settings/members?view=roles');
    expect(pressed()).toEqual(['Roles']);
  });

  it('leads from "Invite people" to Invitations: the link, and adding someone by username', async () => {
    open('/settings/members');
    await userEvent.click(screen.getByRole('button', { name: 'Invite people' }));
    expect(pressed()).toEqual(['Invitations']);
    expect(screen.getByTestId('invite')).toBeInTheDocument();
    expect(screen.getByText('How an invite works.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add a member' }));
    expect(screen.getByRole('dialog', { name: 'Add member' })).toBeInTheDocument();
  });

  it('says why when adding a member would be refused, and does not open the form', async () => {
    addUsers.allowed = false;
    open('/settings/members?view=invitations');
    await userEvent.click(screen.getByTestId('blocked-reason'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

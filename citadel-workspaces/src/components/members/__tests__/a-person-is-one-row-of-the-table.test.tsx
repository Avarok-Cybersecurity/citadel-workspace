/**
 * One person in Members and roles: their role is changed in the row, with the roles the ladder
 * allows; a role you may not change is written as text with the reason; the spaces they were added
 * to are beside it; and the rest is under "more", each action with its reason when it is refused.
 * Your own row says "You" and has nothing under "more".
 *
 * Real: PersonRow, the shared role picker and the Radix select and menu. Nothing is mocked; the
 * rules are passed in, as the People view passes them from the ladder and the permission gates.
 */
import { afterEach, beforeAll, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RoleDefinition } from 'citadel-workspace-client-ts';
import { PersonRow } from '../PersonRow';
import type { MemberRowRules } from '@/components/admin/tabs/MemberRow';
import type { MemberActionBlocks } from '@/components/layout/sidebar/member-actions-gate';
import { ADMIN, GUEST, MEMBER, OWNER } from '@/test-utils/role-table';

const ROLES: RoleDefinition[] = [OWNER, ADMIN, MEMBER, GUEST];
const FREE: MemberActionBlocks = { managePermissions: null, changeRole: null, remove: null };
const rules = (over: Partial<MemberRowRules>): MemberRowRules => ({ roles: ROLES, assignable: new Set(['admin', 'member', 'guest']), isOnlyManager: false, actOnBlocked: null, banBlocked: null, ...over });

interface Given { roleId?: string; isSelf?: boolean; rules?: MemberRowRules; blocks?: MemberActionBlocks; onRoleChange?: Mock; onAction?: Mock; banned?: boolean }
function row(given: Given): void {
  render(
    <div role="table">
      <PersonRow
        member={{ userId: 'priya', username: 'priya', name: 'Priya Raman', roleId: given.roleId ?? 'member', banned: given.banned ?? false, isGuest: false }}
        isSelf={given.isSelf ?? false} title="Platform engineer" spaces="Engineering, Platform reliability"
        rules={given.rules ?? rules({})} blocks={given.blocks ?? FREE} isUpdatingRole={false}
        onRoleChange={given.onRoleChange ?? vi.fn()} onAction={given.onAction ?? vi.fn()}
      />
    </div>,
  );
}

beforeAll((): void => {
  // jsdom lays nothing out; Radix Select scrolls its chosen item into view.
  Element.prototype.scrollIntoView = (): void => {};
});
afterEach(cleanup);

describe('a person in Members and roles', () => {
  it('is a row of the table: name and job title, role, spaces', () => {
    row({});
    const cells: HTMLElement[] = within(screen.getByRole('row')).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent('Priya Raman');
    expect(cells[0]).toHaveTextContent('Platform engineer');
    expect(cells[2]).toHaveTextContent('Engineering, Platform reliability');
  });

  it('has their role changed in the row, from the roles the ladder allows', async () => {
    const onRoleChange: Mock = vi.fn();
    row({ onRoleChange });
    await userEvent.click(screen.getByRole('combobox', { name: 'Role for priya' }));
    expect(screen.getAllByRole('option').map((o: HTMLElement): string => o.textContent ?? '')).toEqual(['Admin', 'Member', 'Guest']);
    await userEvent.click(screen.getByTestId('member-role-option-guest'));
    expect(onRoleChange).toHaveBeenCalledWith('priya', GUEST);
  });

  it('writes a role you may not change as text, and says why', () => {
    row({ roleId: 'owner', rules: rules({ actOnBlocked: 'Their role is not below yours, so only someone above them can change it.' }) });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByTestId('person-role-priya')).toHaveTextContent('Owner. Their role is not below yours');
  });

  it("writes the owner's own role as text: it is not lowered from their own row (control: an admin's own row keeps its picker)", () => {
    row({ roleId: 'owner', isSelf: true });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByTestId('person-role-priya')).toHaveTextContent('Owner. You own this workspace.');
    cleanup();
    row({ roleId: 'admin', isSelf: true });
    expect(screen.getByRole('combobox', { name: 'Role for priya' })).toBeInTheDocument();
  });

  it('writes every role as text for someone who cannot manage roles', () => {
    row({ blocks: { ...FREE, changeRole: 'Only someone who can manage roles can change a role.' } });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByTestId('person-role-priya')).toHaveTextContent('Member. Only someone who can manage roles can change a role.');
  });

  it('keeps permissions, a ban and removal under "more", and asks for the one chosen', async () => {
    const onAction: Mock = vi.fn();
    row({ onAction });
    await userEvent.click(screen.getByRole('button', { name: 'More for Priya Raman' }));
    expect(screen.getAllByRole('menuitem').map((i: HTMLElement): string => i.textContent ?? '')).toEqual(['Permissions for Priya Raman', 'Ban from the workspace', 'Remove from the workspace']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove from the workspace' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ userId: 'priya' }), 'remove');
  });

  it('lists a refused action dimmed, with its reason under the menu', async () => {
    row({ rules: rules({ isOnlyManager: true, banBlocked: 'This is the only member who can manage roles. Give that to someone else first.' }) });
    await userEvent.click(screen.getByRole('button', { name: 'More for Priya Raman' }));
    expect(screen.getByRole('menuitem', { name: 'Remove from the workspace' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: 'Ban from the workspace' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('person-actions-blocked-note')).toHaveTextContent('This is the only member who can manage roles.');
  });

  it('offers to lift a ban where there is one, and shows no role to change', async () => {
    const onAction: Mock = vi.fn();
    row({ banned: true, onAction });
    expect(screen.queryByRole('combobox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'More for Priya Raman' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Lift the ban' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ userId: 'priya' }), 'unban');
  });

  it('says "You" on your own row and offers nothing under "more"', () => {
    row({ isSelf: true });
    expect(screen.getAllByRole('cell')[0]).toHaveTextContent('You');
    expect(screen.queryByRole('button', { name: /More for/ })).toBeNull();
  });
});

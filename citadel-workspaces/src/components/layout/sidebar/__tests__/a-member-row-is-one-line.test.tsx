/**
 * A member's row is one thin line (owner, 2026-12: "via <name>" "just takes up lots of space").
 *
 * Where access comes from is in the row's ⋮ menu and the full member list, on desktop and touch; the
 * row does not mention it. "Your scratchpad" is an icon whose words are in the row's name and in its
 * tooltip, by hover and by focus. Geometry is in checks-sidebar-people.mjs.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MemberListItems } from '../MemberListItems';
import { memberListRows } from './member-list-rows';
import { inheritedRemoveReason } from '@/lib/member-access';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { resetRoles } from '@/lib/workspace-roles/roles-store';
import { loadRoleTable } from '@/test-utils/loaded-role-table';
import { SEED } from '@/test-utils/role-table';

const member = (username: string, displayName: string, accessVia?: string): WorkspaceMember =>
  ({ id: username, username, displayName, isOnline: null, banned: false, roleId: 'member', ...(accessVia ? { accessVia } : {}) }) as WorkspaceMember;

// Test default (rationale): most people cannot remove a member, which is who the menu line is for.
function rows(members: readonly WorkspaceMember[], remove: string | null = 'Only an admin can remove a member'): void {
  render(
    <SidebarProvider><TooltipProvider delayDuration={0} skipDelayDuration={0}>
      <MemberListItems {...memberListRows(members, 'me')} blocks={{ managePermissions: null, changeRole: null, remove }} nameOfLevel={(): string => 'Avarok'}
        openFilesOf={() => null} openChatWith={(): null => null} onEditMember={() => undefined} onRemoveMember={() => undefined} onManagePermissions={() => undefined} onShowAllMembers={() => undefined} />
    </TooltipProvider></SidebarProvider>,
  );
}

const ROSTER: readonly WorkspaceMember[] = [member('me', 'Thomas Braun', 'workspace-root'), member('ada', 'Ada Lovelace', 'workspace-root'), member('john', 'John Doe')];

beforeEach(async (): Promise<void> => { await loadRoleTable(SEED); });
afterEach((): void => { cleanup(); resetRoles(); });

describe('a member whose access comes from another level', () => {
  it('reads like any other member: the row says nothing about it', () => {
    rows(ROSTER);
    expect(screen.getByTestId('member-row-ada').textContent).toBe('AL' + 'Ada Lovelace');
    expect(screen.getByRole('button', { name: /^AL Ada Lovelace Member$/ })).toBe(screen.getByTestId('member-row-ada'));
    expect(screen.getByRole('button', { name: /^JD John Doe Member$/ })).toBe(screen.getByTestId('member-row-john'));
  });

  it('has it written out in the menu, which a long press opens too', () => {
    rows(ROSTER);
    fireEvent.contextMenu(screen.getByTestId('member-row-ada'));
    expect(screen.getByTestId('member-menu-access-from')).toHaveTextContent('Access from Avarok');
  });

  it('is said once to whoever could remove them: the blocked note is the one that says it', () => {
    rows(ROSTER, null);
    fireEvent.contextMenu(screen.getByTestId('member-row-ada'));
    expect(screen.getByText(inheritedRemoveReason('Avarok'))).toBeInTheDocument();
    expect(screen.queryByTestId('member-menu-access-from')).toBeNull();
  });

  it('is not claimed for somebody added to this level', () => {
    rows(ROSTER);
    fireEvent.contextMenu(screen.getByTestId('member-row-john'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.queryByTestId('member-menu-access-from')).toBeNull();
  });
});

describe('your own row', () => {
  it('marks the scratchpad with an icon, and nothing written', () => {
    rows(ROSTER);
    const row: HTMLElement = screen.getByTestId('member-row-me');
    expect(row.textContent).toBe('TB' + 'Thomas Braun');
    expect(row.querySelector('[data-testid="own-scratchpad-mark"] svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^TB Thomas Braun Member Your scratchpad$/ })).toBe(row);
    expect(screen.getAllByTestId('own-scratchpad-mark')).toHaveLength(1);
  });

  it('says only that while the pointer is on the icon', async () => {
    rows(ROSTER);
    const mark: HTMLElement = screen.getByTestId('own-scratchpad-mark');
    fireEvent.pointerEnter(mark);
    fireEvent.pointerMove(mark, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toBe('Your scratchpad');
  });

  it('says it on keyboard focus, beside your name', async () => {
    rows(ROSTER);
    fireEvent.focus(screen.getByTestId('member-row-me'));
    const tip: string = (await screen.findByRole('tooltip')).textContent ?? '';
    expect(tip).toContain('Thomas Braun');
    expect(tip).toContain('Your scratchpad');
  });
});

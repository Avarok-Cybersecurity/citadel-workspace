/**
 * Beside a long name, the NAME truncates and the role badge stays whole.
 *
 * Live at a 280px sidebar the badge read "Mer": every box between the row and
 * the badge was a flex child at `min-width: auto`, so none could be narrower
 * than the name, and the menu button's `overflow-hidden` cut the badge off
 * instead. jsdom has no layout, so this pins the classes that make the chain
 * shrinkable; the geometric check is in the round's browser verification.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MemberListItems } from '../MemberListItems';
import { memberListRows } from './member-list-rows';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { resetRoles } from '@/lib/workspace-roles/roles-store';
import { loadRoleTable } from '@/test-utils/loaded-role-table';
import { SEED } from '@/test-utils/role-table';

const LONG: string = 'Maximilian Alexander Featherstonehaugh-Wolfeschlegel';

function renderRow(roleId: string = 'admin'): HTMLElement | null {
  const member: WorkspaceMember = { id: 'max0924', username: 'max0924', displayName: LONG, banned: false, roleId, isOnline: true } as WorkspaceMember;
  render(
    <SidebarProvider>
      <TooltipProvider>
        <MemberListItems {...memberListRows([member], 'alice0924')} blocks={{ managePermissions: null, changeRole: null, remove: null }} nameOfLevel={(id: string): string => id} onEditMember={vi.fn()} openFilesOf={() => null} openChatWith={(): null => null} onRemoveMember={vi.fn()} onManagePermissions={vi.fn()} onShowAllMembers={vi.fn()} />
      </TooltipProvider>
    </SidebarProvider>,
  );
  return screen.queryByRole('img', { name: roleId === 'admin' ? 'Admin' : 'Member' });
}

beforeEach(async (): Promise<void> => { await loadRoleTable(SEED); });
afterEach(resetRoles);

describe('a sidebar member row', () => {
  it('never lets the role icon, or the group it stands in, shrink', () => {
    const badge: HTMLElement = renderRow() as HTMLElement;
    expect(badge.className).toMatch(/\bshrink-0\b/);
    expect(badge.parentElement?.className).toMatch(/\bshrink-0\b/);
  });

  it('lets every box from the row down to the name shrink below its content', () => {
    renderRow();
    const name: HTMLElement = screen.getByText(LONG);
    expect(name.className).toMatch(/\bmin-w-0\b/);
    expect(name.className).toMatch(/\btruncate\b/);
    // Every ancestor up to the row that is a flex item must be allowed below its content width.
    let box: HTMLElement | null = name.parentElement;
    const chain: string[] = [];
    while (box && box.tagName !== 'LI') {
      chain.push(box.className);
      box = box.parentElement;
    }
    expect(chain.length).toBeGreaterThanOrEqual(3);
    for (const cls of chain) expect(cls, `a box in the chain cannot shrink: "${cls}"`).toMatch(/\bmin-w-0\b/);
  });

  it('marks an owner or an administrator, and leaves an ordinary member\'s row without a mark', () => {
    // A person icon on every row said nothing: everyone here is a member. The role is still in the row's tooltip and menu.
    const named: HTMLElement = renderRow('member') as HTMLElement;
    expect(named.querySelector('svg')).toBeNull();
    expect(named.className).toMatch(/\bsr-only\b/);
  });
});

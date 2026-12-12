/**
 * On Home the sidebar lists the spaces directly under "Spaces".
 *
 * "Home" and the workspace's own row were both highlighted and went to the same place. The
 * workspace's row is drawn only once a space is open, in the card that holds the path back; what
 * its menu offered is beside the heading while Home is on screen.
 *
 * Driven through the real HierarchySidebar. Mocked: `usePermission` (agent I/O).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import { ESTATE, renderHierarchy } from './render-hierarchy';

vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: true, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {} }) as UsePermissionResult,
}));

const tree = (): HTMLElement => screen.getByRole('tree', { name: 'Workspace hierarchy' });
const rootRow = (): HTMLElement | null => within(tree()).queryByTestId(`tree-node-${WORKSPACE_ROOT_ID}`);

describe('the sidebar on Home', () => {
  it('lists the top-level spaces with no row for the workspace, and none of them selected', () => {
    renderHierarchy(ESTATE);
    expect(rootRow()).toBeNull();
    const rows: HTMLElement[] = within(tree()).getAllByRole('treeitem').filter((row: HTMLElement): boolean => (row.dataset.testid ?? '').startsWith('tree-node-'));
    expect(rows.map((row: HTMLElement): string | null => row.getAttribute('aria-label'))).toEqual(['Berlin', 'Munich']);
    for (const row of rows) {
      expect(row).toHaveAttribute('aria-level', '2');
      expect(row).toHaveAttribute('aria-selected', 'false');
    }
  });

  it('keeps the workspace\'s menu, which its row used to carry, and adds from the heading alone', () => {
    renderHierarchy(ESTATE);
    expect(within(screen.getByTestId('workspace-actions')).getByTestId(`tree-node-menu-${WORKSPACE_ROOT_ID}`)).toHaveAccessibleName('Actions for Lexelnet');
    expect(screen.getByTestId('add-node-button')).toBeEnabled();
    expect(within(tree()).queryByTestId(`add-child-row-${WORKSPACE_ROOT_ID}`)).toBeNull();
  });

  it('draws the workspace in the path card once a space is open, and takes its menu from the heading', () => {
    renderHierarchy(ESTATE, '/workspace?nodeId=berlin');
    expect(rootRow()).toHaveAttribute('aria-level', '1');
    expect(within(tree()).getByTestId('tree-node-berlin')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('workspace-actions')).toBeNull();
  });
});

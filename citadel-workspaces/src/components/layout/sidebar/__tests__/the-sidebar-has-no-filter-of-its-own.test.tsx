/**
 * The sidebar has no filter of its own: the search in the middle of the top bar finds a space from
 * any screen, with the path it lives at (lib/search/find-everything), and a second magnifying glass
 * beside "Spaces" did a part of the same thing. What stays beside the heading acts on the list:
 * the workspace's menu on Home, and "+".
 *
 * Driven through the real HierarchySidebar. Mocked: `usePermission` (agent I/O).
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import { ESTATE, renderHierarchy } from './render-hierarchy';

vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: true, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {} }) as UsePermissionResult,
}));

describe('beside "Spaces"', () => {
  it.each([['on Home', '/workspace'], ['inside a space', '/workspace?nodeId=berlin']])('there is no filter %s', (_where: string, entry: string) => {
    renderHierarchy(ESTATE, entry);
    const section: HTMLElement = screen.getByTestId('hierarchy-section');
    expect(within(section).queryByRole('button', { name: /filter/i })).toBeNull();
    expect(within(section).queryByRole('textbox')).toBeNull();
    expect(screen.queryByTestId('tree-search-toggle')).toBeNull();
    // Control: the heading's other button is there, so the section was really drawn.
    expect(within(section).getByTestId('add-node-button')).toBeInTheDocument();
  });
});

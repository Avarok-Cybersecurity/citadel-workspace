/**
 * "Who may do what" on the organisation's cards opens that place's settings, the workspace's too,
 * which is in no tree the server sends.
 * Mocked: `usePermission` -- the permission fetch is agent I/O.
 */
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import { askNodeAction } from '@/lib/node-actions-request';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { ESTATE, renderHierarchy } from './render-hierarchy';

vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: true, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {} }) as UsePermissionResult,
}));

describe('settings asked for from the organisation', () => {
  it.each([[WORKSPACE_ROOT_ID, 'Lexelnet Settings'], ['berlin', 'Berlin Settings']])('open for %s', async (nodeId: string, title: string) => {
    renderHierarchy(ESTATE);
    act((): void => askNodeAction({ action: 'settings', nodeId }));
    expect((await screen.findByTestId('admin-modal')).textContent).toContain(title);
  });
});

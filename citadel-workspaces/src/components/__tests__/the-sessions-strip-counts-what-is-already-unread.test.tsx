/**
 * The Active Sessions strip's badges are the notification service's per-session counts. The hook
 * kept them in state fed only by 'unread-count-changed', starting from an empty map, so a strip
 * mounted after a notice arrived (a route change, a reload of the strip) showed no badge until the
 * next change anywhere: a copy of the count that missed its source.
 *
 * Stood in: the sync of the selected session's peers (network). Real: the hook, the service.
 * Control: seed the state with `new Map()` again and this fails at 0.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../sync-selected-session-peers', () => ({ syncSelectedSessionPeers: async (): Promise<void> => undefined }));

import { useOrphanSessions } from '../useOrphanSessions';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { notificationService } from '@/lib/notification-service';
import { NotificationPriority } from '@/lib/notification-service/types';

const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
  <MemoryRouter><ConfirmDialogProvider>{children}</ConfirmDialogProvider></MemoryRouter>
);

afterEach(() => {
  for (const n of notificationService.getNotifications()) notificationService.removeNotification(n.id);
});

describe('the sessions strip', () => {
  it('shows what was unread before it mounted', () => {
    notificationService.addSystemNotification('Heads up', 'x', NotificationPriority.NORMAL, '31');
    const { result } = renderHook(() => useOrphanSessions(), { wrapper });
    expect(result.current.notificationCounts.get('31')).toBe(1);
  });
});

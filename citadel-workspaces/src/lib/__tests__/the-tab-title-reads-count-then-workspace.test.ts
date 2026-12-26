/** The tab title inside a workspace: "(N) <Workspace>", owner request 2026-12-16. */
import { describe, it, expect } from 'vitest';
import { formatDocumentTitle } from '@/lib/document-title';
import { bellUnreadCount } from '@/lib/notification-service/unread-counts';
import { NotificationPriority, NotificationType, type Notification } from '@/lib/notification-service/types';

describe('formatDocumentTitle', () => {
  it('is the workspace name alone with nothing unread', () => {
    expect(formatDocumentTitle({ count: 0, workspaceName: 'Tidewater' })).toBe('Tidewater');
  });

  it('puts the count in front in brackets', () => {
    expect(formatDocumentTitle({ count: 1, workspaceName: 'Tidewater' })).toBe('(1) Tidewater');
  });

  it('writes the count as the bell writes it, which does not cap', () => {
    expect(formatDocumentTitle({ count: 150, workspaceName: 'Tidewater' })).toBe('(150) Tidewater');
  });

  it('falls back to the product name while no workspace name is loaded', () => {
    expect(formatDocumentTitle({ count: 0, workspaceName: undefined })).toBe('Citadel Workspaces');
    expect(formatDocumentTitle({ count: 0, workspaceName: '   ' })).toBe('Citadel Workspaces');
    expect(formatDocumentTitle({ count: 2, workspaceName: '' })).toBe('(2) Citadel Workspaces');
  });
});

describe('bellUnreadCount', () => {
  const note = (id: string, read: boolean, recipient_cid?: string): Notification => ({
    id, read, recipient_cid, timestamp: 0, type: NotificationType.SYSTEM, title: 't', content: 'c', priority: NotificationPriority.NORMAL, osReach: 'never',
  });

  it('counts every unread notification it is given, session-scoped or not', () => {
    expect(bellUnreadCount([note('a', false, '7'), note('b', true, '7'), note('c', false)])).toBe(2);
    expect(bellUnreadCount([])).toBe(0);
  });
});

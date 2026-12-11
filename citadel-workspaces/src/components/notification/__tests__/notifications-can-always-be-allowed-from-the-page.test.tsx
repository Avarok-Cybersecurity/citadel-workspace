/**
 * The page's side of system notifications (OsNotificationsControl.tsx, BellOsPrompt.tsx): the
 * bell offers "Turn on notifications" for as long as they are not on, and only that click asks the
 * browser. Blocked, it says how to unblock and offers
 * no button that cannot work. Allowed, a test notification reports what the browser said: shown,
 * or not, with where to look on the system. Over a fake Notification API (CI cannot drive the OS).
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { heldForTheOs } from '@/lib/notification-service/os-permission';
import { noticesHeard } from '@/lib/agent-conversations/capabilities';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installFakeNotificationApi, type FakeNotificationApi } from '@/lib/notification-service/__tests__/fake-notification-api';
import { BellOsPrompt } from '../BellOsPrompt';
import { OsNotificationsControl } from '../OsNotificationsControl';
import { useOsPermission, type OsPermissionState } from '../use-os-permission';

function Settings(): JSX.Element {
  const os: OsPermissionState = useOsPermission();
  return <OsNotificationsControl permission={os.permission} ask={os.ask} />;
}

afterEach(() => { vi.unstubAllGlobals(); act(() => heldForTheOs.set(false)); });

describe('the bell', () => {
  it('offers it before anything was missed, so "Not now" up front is never the last chance', () => {
    installFakeNotificationApi('default');
    render(<BellOsPrompt />);
    expect(screen.getByRole('button', { name: 'Turn on notifications' })).toBeTruthy();
  });

  it('says nothing to a member whose installed agent already shows them', () => {
    installFakeNotificationApi('default');
    act(() => { agentMode.set('loopback'); noticesHeard.set(true); });
    render(<BellOsPrompt />);
    expect(screen.queryByRole('region')).toBeNull();
    act(() => { agentMode.set('undecided'); noticesHeard.set(false); });
  });

  it('asks the browser on the click, and goes quiet once allowed', async () => {
    const api: FakeNotificationApi = installFakeNotificationApi('default');
    act(() => heldForTheOs.set(true));
    render(<BellOsPrompt />);
    expect(api.asked()).toBe(0);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' })); });
    expect(api.asked()).toBe(1);
    expect(screen.queryByTestId('os-notifications-control')).toBeNull();
  });

  it('keeps offering it when the member says no at the prompt', async () => {
    const api: FakeNotificationApi = installFakeNotificationApi('default');
    api.answer = 'denied';
    act(() => heldForTheOs.set(true));
    render(<BellOsPrompt />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' })); });
    expect(screen.getByTestId('notification-help').textContent).toMatch(/blocking notifications from Citadel.*Come back to this window/);
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).toBeNull();
  });
});

describe('allowed, a test notification', () => {
  it('reports that the browser showed it, and where to look if it did not appear', async () => {
    const api: FakeNotificationApi = installFakeNotificationApi('granted');
    render(<Settings />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send a test notification' })); });
    await vi.waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/says it showed/));
    expect(api.shown).toEqual(['Citadel notifications are on']);
    expect(screen.getByRole('status').textContent).toMatch(/System Settings → Notifications/);
  });

  it('says plainly when the browser could not show it', async () => {
    const api: FakeNotificationApi = installFakeNotificationApi('granted');
    api.outcome = 'error';
    render(<Settings />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send a test notification' })); });
    await vi.waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/could not show a test notification\. Check .*System Settings → Notifications/));
  });

  it('picks up a permission changed in the browser when the window comes back', () => {
    const api: FakeNotificationApi = installFakeNotificationApi('denied');
    render(<Settings />);
    expect(screen.queryByRole('button', { name: 'Send a test notification' })).toBeNull();
    api.setPermission('granted');
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(screen.getByRole('button', { name: 'Send a test notification' })).toBeTruthy();
  });
});

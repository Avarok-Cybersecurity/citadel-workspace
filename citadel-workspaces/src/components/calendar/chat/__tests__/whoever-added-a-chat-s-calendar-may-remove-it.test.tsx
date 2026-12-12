/**
 * A chat's Calendar can be taken out of the chat by whoever added it, or by someone who manages
 * the workspace's apps, and by no one else (the kernel's rule, apps_lifecycle.rs). The choice
 * says that everyone in the chat loses it, has no default for the saved events, and says why
 * when the server refuses, with a way to try again. Opened, the question has focus; cancelled (or Escape), focus is back on
 * the button. Over the real uninstall rule and the marketplace's confirmation.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor, within, type RenderResult } from '@testing-library/react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { installOf } from '@/test/app-install-fixture';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import type { Tri } from '@/lib/citadel-apps/scope-options';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import type { AppZoneEnvironment, ZoneDataPort } from '@/components/office/app-zone/app-zone-environment';
import { ChatCalendarRemove } from '../ChatCalendarRemove';

const INSTALL: AppInstall = installOf(CALENDAR_APP_ID, { PeerChat: { members: ['alice', 'bob'] } }, { id: 'with-bob', installed_by: 'alice' });

type Asked = { installId: string; purge: boolean };

const NOTHING: () => void = (): void => undefined;

type Env = { env: Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'>; asked: Asked[] };

function envFor(me: string, managesApps: Tri, answer: AppsResult<string>): Env {
  const asked: Asked[] = [];
  const refuse = (): never => { throw new Error('removing asks for nothing else'); };
  const data: ZoneDataPort = {
    listing: refuse, installs: refuse, setDisabledForMe: refuse, surfaceChoices: async () => ({ ok: true, value: new Map() }), setPeerConsentForMe: refuse, install: refuse,
    uninstall: async (installId: string, purge: boolean): Promise<AppsResult<string>> => { asked.push({ installId, purge }); return answer; },
  };
  return { env: { me, managesApps, data }, asked };
}

describe("whoever added a chat's Calendar may remove it", () => {
  it('is offered to whoever added it, says everyone loses it, and keeps the events when asked to', async () => {
    const { env, asked }: Env = envFor('alice', 'no', { ok: true, value: 'with-bob' });
    const removed: Mock<() => void> = vi.fn<() => void>();
    render(<ChatCalendarRemove env={env} install={INSTALL} onRemoved={removed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this chat' }));
    expect(screen.getByTestId('chat-calendar-remove').textContent).toContain('Everyone in this chat loses its Calendar, not only you.');
    expect(screen.getByRole('group', { name: 'Remove the Calendar from this chat?' })).toBe(document.activeElement);
    expect((screen.getByRole('button', { name: 'Remove from chat' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('apps-uninstall-keep'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from chat' }));
    await waitFor(() => expect(asked).toEqual([{ installId: 'with-bob', purge: false }]));
    await waitFor(() => expect(removed).toHaveBeenCalledTimes(1));
  });

  it('gives focus back to its button when cancelled, by Cancel or Escape', async () => {
    const { env, asked }: Env = envFor('alice', 'no', { ok: true, value: 'with-bob' });
    render(<ChatCalendarRemove env={env} install={INSTALL} onRemoved={NOTHING} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove from this chat' })));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this chat' }));
    fireEvent.keyDown(screen.getByRole('group', { name: 'Remove the Calendar from this chat?' }), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove from this chat' })));
    expect(asked).toEqual([]);
  });

  it('is offered to someone who manages the apps, and to no other member', () => {
    const admin: Env = envFor('boss', 'yes', { ok: true, value: 'with-bob' });
    const { unmount }: RenderResult = render(<ChatCalendarRemove env={admin.env} install={INSTALL} onRemoved={NOTHING} />);
    expect(screen.getByRole('button', { name: 'Remove from this chat' })).toBeTruthy();
    unmount();
    const bob: Env = envFor('bob', 'no', { ok: true, value: 'with-bob' });
    render(<ChatCalendarRemove env={bob.env} install={INSTALL} onRemoved={NOTHING} />);
    expect(screen.queryByTestId('chat-calendar-remove')).toBeNull();
  });

  it("says why when the server refuses, and removes it again with the same choice on Try again", async () => {
    const { env, asked }: Env = envFor('alice', 'no', { ok: false, refusal: 'Unavailable' });
    render(<ChatCalendarRemove env={env} install={INSTALL} onRemoved={NOTHING} />);
    const outcome: HTMLElement = screen.getByTestId('chat-calendar-remove-outcome');
    expect(outcome.getAttribute('aria-live')).toBe('assertive');
    expect(outcome.textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this chat' }));
    expect(screen.getByTestId('apps-uninstall-purge').closest('label')?.textContent).toContain('Everyone’s events in this chat are deleted for good.');
    fireEvent.click(screen.getByTestId('apps-uninstall-purge'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from chat' }));
    await waitFor(() => expect(outcome.textContent).toMatch(/^The Calendar was not removed: [^.]+\./));
    fireEvent.click(within(outcome).getByRole('button'));
    await waitFor(() => expect(asked).toEqual([{ installId: 'with-bob', purge: true }, { installId: 'with-bob', purge: true }]));
  });
});

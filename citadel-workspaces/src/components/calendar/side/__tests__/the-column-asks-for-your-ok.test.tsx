/**
 * The Calendar beside the page (CalendarSide.tsx) shows why the Calendar does not run for the
 * member and what to do, as a tab does, never one "not set up" line for every reason: the owner's
 * case, a Calendar waiting on the member's OK, offers "Allow and start" right there. And with a
 * chat's Calendar the member is in, the column offers it beside the workspace's.
 *
 * Real: CalendarSide, WithCalendar, AppZonePage and its zone data, usePlacedApp, zoneView and the
 * placeholder. Doubles: the apps transport (the I/O boundary: a server whose answers each case
 * sets), the signed-in workspace state, the permission hook, and the runtime (null: no case runs it).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AppInstall, AppsRequest } from 'citadel-workspace-client-ts';
import type { AppsAnswer } from '@/lib/citadel-apps/wire/apps-answer';
import { installOf } from '@/test/app-manifests';

const CALENDAR: string = 'net.avarok.calendar';
const server: { installs: AppInstall[]; listed: number; hold: Promise<void> | null } = vi.hoisted(() => ({ installs: [], listed: 0, hold: null }));

vi.mock('@/lib/citadel-apps/apps-api', async () => {
  const { listingOf: listing } = await import('@/test/app-manifests');
  return {
    sessionAppsTransport: {
      request: async (request: AppsRequest): Promise<AppsAnswer | null> => {
        if (request === 'ListInstalls') {
          server.listed++;
          if (server.hold !== null) await server.hold;
          return { kind: 'installs', installs: [...server.installs], disabledForMe: [], peerForMe: [] };
        }
        if (typeof request === 'object' && 'GetListing' in request) {
          return { kind: 'listing', listing: { ...listing({ id: CALENDAR, name: 'Calendar', surfaces: ['node_tab'] }), source: 'FirstParty' } };
        }
        return { kind: 'refused', refusal: 'Unavailable' };
      },
    },
  };
});
vi.mock('@/contexts/WorkspaceContext', () => ({ useWorkspace: (): unknown => ({ state: { currentUser: { username: 'alice' }, nodes: {} } }) }));
vi.mock('@/hooks/use-permission', () => ({ usePermission: (): unknown => ({ allowed: false, loading: false, unanswered: false, answered: true }) }));
vi.mock('@/components/office/app-zone/lazy-runtime', () => ({ pageZoneRuntime: null }));

const { default: CalendarSide } = await import('../CalendarSide');

const TOPICS: AppInstall['granted'] = ['group.topic.subscribe', 'group.topic.publish'];

describe('the Calendar column', () => {
  it('reads the installs once, and draws its picker and its calendar together, never one after the other', async () => {
    server.installs = [installOf(CALENDAR, 'Workspace', { id: 'ws', source: 'FirstParty', granted: TOPICS }), installOf(CALENDAR, { PeerChat: { members: ['alice', 'bob'] } }, { id: 'bob', source: 'FirstParty', granted: TOPICS })];
    let release: () => void = (): void => {};
    server.hold = new Promise<void>((r: () => void): void => { release = r; });
    render(<CalendarSide me="alice" />);
    await screen.findByText('Loading the Calendar…');
    expect(screen.queryByTestId('calendar-side-picker')).toBeNull();
    release();
    await screen.findByTestId('calendar-side-picker');
    expect(screen.getByTestId('app-zone-required')).toBeTruthy();
    expect(server.listed).toBe(1);
  });

  beforeEach((): void => { cleanup(); server.installs = []; server.listed = 0; server.hold = null; });

  it('asks for your OK where the Calendar waits on it, with the button to give it', async () => {
    server.installs = [installOf(CALENDAR, 'Workspace', { id: 'ws', source: 'FirstParty', granted: TOPICS })];
    render(<CalendarSide me="alice" />);
    expect((await screen.findByTestId('app-zone-required')).getAttribute('data-zone-state')).toBe('needs-answer');
    expect(screen.getByRole('button', { name: 'Allow and start Calendar' })).toBeTruthy();
    expect(screen.queryByText(/not set up/)).toBeNull();
  });

  it("offers a chat's Calendar beside the workspace's (control: with none, no choice is shown)", async () => {
    server.installs = [installOf(CALENDAR, 'Workspace', { id: 'ws', source: 'FirstParty', granted: TOPICS })];
    render(<CalendarSide me="alice" />);
    await screen.findByTestId('app-zone-required');
    expect(screen.queryByTestId('calendar-side-picker')).toBeNull();
    cleanup();
    server.installs = [...server.installs, installOf(CALENDAR, { PeerChat: { members: ['alice', 'bob'] } }, { id: 'bob', source: 'FirstParty', granted: TOPICS })];
    render(<CalendarSide me="alice" />);
    expect(await screen.findByRole('button', { name: 'Chat with bob' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Workspace' }).getAttribute('aria-pressed')).toBe('true');
  });
});

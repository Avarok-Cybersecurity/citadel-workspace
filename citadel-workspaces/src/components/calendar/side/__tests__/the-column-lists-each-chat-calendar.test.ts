/**
 * The Calendar column's calendars (side-calendars.ts): the workspace's first, then each chat the
 * member is in that has the Calendar, once, by the chat's label; never another app's install,
 * one waiting on an admin, or a chat the member is not in. Pure.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { installOf } from '@/test/app-manifests';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { chatLabel } from '../../use-calendar-places';
import { sideCalendars, type SideCalendar } from '../side-calendars';

const labels = (installs: readonly AppInstall[]): string[] => sideCalendars(installs, 'alice', chatLabel).map((c: SideCalendar) => c.label);

describe('the Calendar column', () => {
  it('lists the workspace, then each chat with the Calendar that the member is in', () => {
    const installs: AppInstall[] = [
      installOf(CALENDAR_APP_ID, 'Workspace', { id: 'ws' }),
      installOf(CALENDAR_APP_ID, { PeerChat: { members: ['bob', 'alice'] } }, { id: 'bob' }),
      installOf(CALENDAR_APP_ID, { GroupChat: { group_id: 'g', members: ['alice', 'bob', 'carol'] } }, { id: 'g' }),
    ];
    expect(labels(installs)).toEqual(['Workspace', 'Chat with bob', 'Group chat with bob, carol']);
    expect(sideCalendars(installs, 'alice', chatLabel)[1]?.chat).toEqual({ kind: 'peer_chat', peer: 'bob' });
  });

  it('leaves out other apps, chats the member is not in, installs not running, and repeats', () => {
    const installs: AppInstall[] = [
      installOf('com.acme.kanban', { PeerChat: { members: ['bob', 'alice'] } }, { id: 'k' }),
      installOf(CALENDAR_APP_ID, { PeerChat: { members: ['bob', 'carol'] } }, { id: 'other' }),
      installOf(CALENDAR_APP_ID, { PeerChat: { members: ['alice', 'dan'] } }, { id: 'dan', state: { Suspended: { reason: 'admin' } } }),
      installOf(CALENDAR_APP_ID, { PeerChat: { members: ['alice', 'bob'] } }, { id: 'b1' }),
      installOf(CALENDAR_APP_ID, { PeerChat: { members: ['bob', 'alice'] } }, { id: 'b2' }),
    ];
    expect(labels(installs)).toEqual(['Workspace', 'Chat with bob']);
  });
});

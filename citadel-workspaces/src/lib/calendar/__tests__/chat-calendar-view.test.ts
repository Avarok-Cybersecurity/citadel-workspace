/**
 * Which Calendar a chat opens (chat-calendar-view.ts): the install whose scope names this chat,
 * never another chat's and never a page's, and whether it can run for this member now. Pure.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { installOf, listingOf } from '@/test/app-manifests';
import { CALENDAR_APP_ID } from '../app-id';
import { chatCalendarView } from '../chat-calendar-view';

const CALENDAR: ListedApp = listedApps([listingOf({ id: CALENDAR_APP_ID, name: 'Calendar', version: '1.4.0', surfaces: ['node_tab'] })])[0] as ListedApp;
const facts = (f: Partial<ZoneFacts>): ZoneFacts => ({
  listing: CALENDAR, installs: [], me: 'alice', nodeId: 'root', ancestors: [], disabledForMe: new Set(), peerForMe: new Map(), mayInstall: 'yes', ...f,
});
const DESIGN: ChatPlace = { kind: 'group_chat', groupId: 'g-design', members: ['bob'] };
const WITH_BOB: ChatPlace = { kind: 'peer_chat', peer: 'bob' };
const designs: AppInstall = installOf(CALENDAR_APP_ID, { GroupChat: { group_id: 'g-design', members: ['alice', 'bob'] } }, { id: 'design' });
const withBob: AppInstall = installOf(CALENDAR_APP_ID, { PeerChat: { members: ['bob', 'alice'] } }, { id: 'with-bob' });

describe("a chat's Calendar", () => {
  it("opens the install that names this chat, and no other chat's or page's", () => {
    const others: AppInstall[] = [installOf(CALENDAR_APP_ID, 'Workspace', { id: 'ws' }), installOf(CALENDAR_APP_ID, { GroupChat: { group_id: 'g-ops', members: ['alice'] } }, { id: 'ops' }), installOf(CALENDAR_APP_ID, { PeerChat: { members: ['alice', 'carol'] } }, { id: 'carol' })];
    expect(chatCalendarView(facts({ installs: [...others, designs, withBob] }), DESIGN)).toEqual({ kind: 'ready', install: designs, manifest: CALENDAR.manifest });
    expect(chatCalendarView(facts({ installs: [...others, designs, withBob] }), WITH_BOB)).toEqual({ kind: 'ready', install: withBob, manifest: CALENDAR.manifest });
    expect(chatCalendarView(facts({ installs: others }), DESIGN)).toEqual({ kind: 'absent', app: CALENDAR });
    expect(chatCalendarView(facts({ installs: [installOf('com.acme.kanban', designs.scope)] }), DESIGN)).toEqual({ kind: 'absent', app: CALENDAR });
  });

  it('says when it is turned off, waiting on an admin, still loading, unreadable or not offered', () => {
    expect(chatCalendarView(facts({ installs: [designs], disabledForMe: new Set(['design']) }), DESIGN)).toEqual({ kind: 'disabled', install: designs });
    expect(chatCalendarView(facts({ installs: [{ ...designs, state: { NeedsConsent: { version: '2.0.0', reason: 'CapabilitiesGrew' } } }] }), DESIGN)).toEqual({ kind: 'waiting' });
    expect(chatCalendarView(facts({ installs: 'loading' }), DESIGN)).toEqual({ kind: 'loading' });
    expect(chatCalendarView(facts({ me: null, installs: [designs] }), DESIGN)).toEqual({ kind: 'loading' });
    expect(chatCalendarView(facts({ installs: 'failed' }), DESIGN)).toEqual({ kind: 'failed' });
    expect(chatCalendarView(facts({ listing: 'unavailable' }), DESIGN)).toEqual({ kind: 'unavailable' });
  });
});

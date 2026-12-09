/**
 * What a chat member sends to add the Calendar to the chat (chat-install.ts): the chat's own
 * scope with both or all of its members, everything the Calendar does not mark optional, and its
 * chat store, under the key its listing names. Pure.
 */
import { describe, expect, it } from 'vitest';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import { cap, listingOf, PUBLISHER_KEY } from '@/test/app-manifests';
import type { InstallChoice } from '@/lib/workspace-service/apps-operations';
import { CALENDAR_APP_ID } from '../app-id';
import { chatCalendarChoice } from '../chat-install';

const CALENDAR: ListedApp = listedApps([listingOf({
  id: CALENDAR_APP_ID, name: 'Calendar', scopes: ['workspace', 'peer_chat', 'group_chat'],
  capabilities: [cap('storage.user'), cap('storage.scope', true), cap('clipboard.write', true), cap('notifications')],
})])[0] as ListedApp;

describe('adding the Calendar to a chat', () => {
  it('installs at the chat with both people, and grants what it needs plus the chat store', () => {
    const c: InstallChoice = chatCalendarChoice(CALENDAR, { kind: 'peer_chat', peer: 'bob' }, 'alice');
    expect(c.scope).toEqual({ PeerChat: { members: ['alice', 'bob'] } });
    expect(c.granted).toEqual(['storage.user', 'storage.scope', 'notifications']);
    expect([c.appId, c.pinnedPublisherKey, c.injectRequirement]).toEqual([CALENDAR_APP_ID, PUBLISHER_KEY, false]);
  });

  it("names every member of a group chat, the adder once", () => {
    const c: InstallChoice = chatCalendarChoice(CALENDAR, { kind: 'group_chat', groupId: 'g', members: ['bob', 'alice', 'carol'] }, 'alice');
    expect(c.scope).toEqual({ GroupChat: { group_id: 'g', members: ['alice', 'bob', 'carol'] } });
  });
});

/**
 * Placement: every scope reads as a space, the workspace, people, a chat or "just me"; a chat and
 * the Scratchpad each hold exactly the installs made into them, once per app, oldest first.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall, InstallScope } from 'citadel-workspace-client-ts';
import { installOf } from '@/test/app-install-fixture';
import { conversationAppIds, installsIn, placementOf, scopeIsHere, type ConversationPlace } from '../placement';

const at = (appId: string, scope: InstallScope, ms: bigint, id: string = `${appId}@${ms}`): AppInstall => installOf(appId, scope, { id, installed_at_ms: ms });
const WITH_BOB: ConversationPlace = { kind: 'chat', chat: { kind: 'peer_chat', peer: 'bob' } };
const DESIGN: ConversationPlace = { kind: 'chat', chat: { kind: 'group_chat', groupId: 'g-design', members: ['alice', 'bob', 'carol'] } };
const ME: ConversationPlace = { kind: 'me' };

describe('placement', () => {
  it('reads every scope as the place it puts the app', () => {
    expect(placementOf('Workspace', 'alice')).toEqual({ kind: 'workspace' });
    expect(placementOf({ Node: 'n-1' }, 'alice')).toEqual({ kind: 'space', nodeId: 'n-1', below: false });
    expect(placementOf({ NodeTree: 'n-1' }, 'alice')).toEqual({ kind: 'space', nodeId: 'n-1', below: true });
    expect(placementOf({ Users: ['bob'] }, 'alice')).toEqual({ kind: 'people', people: ['bob'] });
    expect(placementOf({ SelfOnly: 'alice' }, 'alice')).toEqual({ kind: 'me' });
    expect(placementOf({ SelfOnly: 'bob' }, 'alice')).toEqual({ kind: 'people', people: ['bob'] });
    expect(placementOf({ PeerChat: { members: ['alice', 'bob'] } }, 'alice')).toEqual(WITH_BOB);
    expect(placementOf({ PeerChat: { members: ['bob', 'carol'] } }, 'alice')).toEqual({ kind: 'people', people: ['bob', 'carol'] });
    expect(placementOf({ GroupChat: { group_id: 'g-design', members: ['alice', 'bob', 'carol'] } }, 'alice')).toEqual(DESIGN);
  });

  it('a conversation holds only the installs made into it (control: each scope matches its own place)', () => {
    const peer: InstallScope = { PeerChat: { members: ['alice', 'bob'] } };
    const group: InstallScope = { GroupChat: { group_id: 'g-design', members: ['alice', 'bob'] } };
    expect([scopeIsHere(peer, WITH_BOB, 'alice'), scopeIsHere(group, DESIGN, 'alice'), scopeIsHere({ SelfOnly: 'alice' }, ME, 'alice')]).toEqual([true, true, true]);
    expect([scopeIsHere(peer, DESIGN, 'alice'), scopeIsHere(group, WITH_BOB, 'alice'), scopeIsHere({ SelfOnly: 'bob' }, ME, 'alice')]).toEqual([false, false, false]);
    expect([scopeIsHere('Workspace', ME, 'alice'), scopeIsHere({ Node: 'n-1' }, WITH_BOB, 'alice'), scopeIsHere({ PeerChat: { members: ['alice', 'carol'] } }, WITH_BOB, 'alice')]).toEqual([false, false, false]);
  });

  it('gives one tab per app, in the order first installed', () => {
    const installs: AppInstall[] = [
      at('dev.poll', { PeerChat: { members: ['alice', 'bob'] } }, 30n),
      at('net.avarok.calendar', { PeerChat: { members: ['bob', 'alice'] } }, 10n),
      at('dev.poll', { PeerChat: { members: ['alice', 'bob'] } }, 40n),
      at('dev.notes', 'Workspace', 1n),
      at('dev.lanes', { SelfOnly: 'alice' }, 5n),
    ];
    expect(conversationAppIds(installs, WITH_BOB, 'alice')).toEqual(['net.avarok.calendar', 'dev.poll']);
    expect(installsIn(installs, WITH_BOB, 'alice').map((i: AppInstall) => i.id)).toEqual(['net.avarok.calendar@10', 'dev.poll@30', 'dev.poll@40']);
    expect(conversationAppIds(installs, ME, 'alice')).toEqual(['dev.lanes']);
    expect(conversationAppIds(installs, DESIGN, 'alice')).toEqual([]);
  });
});

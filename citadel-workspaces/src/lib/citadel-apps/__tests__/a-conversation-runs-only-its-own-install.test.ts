/**
 * An app tab in a conversation runs the install made into that conversation and no other, says
 * when it is turned off or waiting, and closes its running app for the reason the install list
 * gives (gone, turned off, a new release) before the reason the next view gives.
 */
import { describe, expect, it } from 'vitest';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import { listedApps, type ListedApp } from '../listing-model';
import { listingOf, installOf } from '@/test/app-manifests';
import { conversationAppView, conversationCloseReason, type ConversationAppView } from '../conversation-app-view';
import type { ConversationPlace } from '../placement';

const POLL: ListedApp = listedApps([listingOf({ id: 'dev.poll', name: 'Quick Poll' })])[0] as ListedApp;
const WITH_BOB: ConversationPlace = { kind: 'chat', chat: { kind: 'peer_chat', peer: 'bob' } };
const ME: ConversationPlace = { kind: 'me' };
const inChat: AppInstall = installOf('dev.poll', { PeerChat: { members: ['alice', 'bob'] } }, { id: 'chat-poll' });
const mine: AppInstall = installOf('dev.poll', { SelfOnly: 'alice' }, { id: 'my-poll' });
const facts = (installs: readonly AppInstall[], over: Partial<ZoneFacts> = {}): ZoneFacts => ({
  listing: POLL, installs, me: 'alice', nodeId: 'workspace-root', ancestors: [], disabledForMe: new Set(), peerForMe: new Map(), mayInstall: 'yes', ...over,
});
const kindOf = (v: ConversationAppView): string => (v.kind === 'ready' ? `ready:${v.install.id}` : v.kind);

describe('an app tab in a conversation', () => {
  it('runs this conversation’s install, and only it', () => {
    expect(kindOf(conversationAppView(facts([mine, inChat]), WITH_BOB, 'dev.poll'))).toBe('ready:chat-poll');
    expect(kindOf(conversationAppView(facts([mine, inChat]), ME, 'dev.poll'))).toBe('ready:my-poll');
    expect(kindOf(conversationAppView(facts([installOf('dev.poll', 'Workspace')]), WITH_BOB, 'dev.poll'))).toBe('absent');
  });

  it('says what it waits for', () => {
    expect(kindOf(conversationAppView(facts([inChat], { disabledForMe: new Set(['chat-poll']) }), WITH_BOB, 'dev.poll'))).toBe('disabled');
    expect(kindOf(conversationAppView(facts([{ ...inChat, state: { Suspended: { reason: 'review' } } }]), WITH_BOB, 'dev.poll'))).toBe('waiting');
    expect(kindOf(conversationAppView(facts('loading' as never), WITH_BOB, 'dev.poll'))).toBe('loading');
    expect(kindOf(conversationAppView(facts([inChat], { listing: 'failed' }), WITH_BOB, 'dev.poll'))).toBe('failed');
    expect(kindOf(conversationAppView(facts([inChat], { listing: 'unavailable' }), WITH_BOB, 'dev.poll'))).toBe('unavailable');
  });

  it('closes for the reason the install list gives first', () => {
    const ready: ConversationAppView = conversationAppView(facts([inChat]), WITH_BOB, 'dev.poll');
    expect(conversationCloseReason(inChat, facts([]), { kind: 'absent', app: POLL })).toBe('uninstall');
    expect(conversationCloseReason(inChat, facts([inChat], { disabledForMe: new Set(['chat-poll']) }), ready)).toBe('access_revoked');
    const newer: AppInstall = { ...inChat, manifest_sha256: '2'.repeat(64) };
    expect(conversationCloseReason(inChat, facts([newer]), conversationAppView(facts([newer]), WITH_BOB, 'dev.poll'))).toBe('version_update');
    expect(conversationCloseReason(inChat, facts([inChat]), ready)).toBe('unmount');
  });
});

/**
 * An app installed into a chat (a peer group, or a direct chat): the scope built from the chat it
 * was opened in, the choice offered only there and only with the scoped permission, the people it
 * names, its key (the kernel's, byte for byte), and that it never shows on a page.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { chatScopeOf, namedMembers, scopeIsChat, scopeKindOf, type ChatPlace } from '../chat-scope';
import { installScopeOf, scopeOption, type Authority, type ScopeContext, type Tri } from '../scope-options';
import { scopeSentence } from '../scope-sentence';
import { covers } from '../install-covers';
import { scopeKeyOf } from '../runtime/zone-context';
import { isInstallScope } from '../wire/install-shape';

const GROUP: ChatPlace = { kind: 'group_chat', groupId: 'g-7', members: ['bob', 'carol'] };
const PEER: ChatPlace = { kind: 'peer_chat', peer: 'bob' };
const holding = (held: readonly string[]): Authority => ({ holds: (p: string): Tri => (held.includes(p) ? 'yes' : 'no') });
const ctx = (chat: ChatPlace | null, held: readonly string[] = ['AppInstallScoped']): ScopeContext => ({
  scopes: ['workspace', 'node', 'self', 'group_chat', 'peer_chat'], audience: { kind: 'global' }, nodeId: null, chat, rootId: 'root', authority: holding(held),
});
const sha256Hex = async (b: Uint8Array): Promise<string> => createHash('sha256').update(b).digest('hex');

describe('installing into a chat', () => {
  it('builds the scope of the chat it was opened in, with the installer among its members', () => {
    expect(chatScopeOf(GROUP, 'alice')).toEqual({ GroupChat: { group_id: 'g-7', members: ['alice', 'bob', 'carol'] } });
    expect(chatScopeOf({ ...GROUP, members: ['alice', 'bob'] }, 'alice')).toEqual({ GroupChat: { group_id: 'g-7', members: ['alice', 'bob'] } });
    expect(chatScopeOf(PEER, 'alice')).toEqual({ PeerChat: { members: ['alice', 'bob'] } });
    expect(installScopeOf('group_chat', 'alice', null, [], GROUP)).toEqual(chatScopeOf(GROUP, 'alice'));
    expect(installScopeOf('peer_chat', 'alice', null, [], PEER)).toEqual(chatScopeOf(PEER, 'alice'));
  });

  it('offers a chat only from that kind of chat; control: offered there', () => {
    expect(scopeOption('group_chat', ctx(null)).reason).toBe('Open a group chat first to add the app to it.');
    expect(scopeOption('group_chat', ctx(PEER)).enabled).toBe(false);
    expect(scopeOption('peer_chat', ctx(GROUP)).reason).toBe('Open a chat with someone first to add the app to it.');
    expect(installScopeOf('peer_chat', 'alice', null, [], GROUP)).toBeNull();
    expect(scopeOption('group_chat', ctx(GROUP))).toEqual({ choice: 'group_chat', enabled: true, reason: null });
    expect(scopeOption('peer_chat', ctx(PEER))).toEqual({ choice: 'peer_chat', enabled: true, reason: null });
  });

  it('takes the scoped permission as chosen people does; control: offered with it', () => {
    expect(scopeOption('peer_chat', ctx(PEER, ['AppInstall'])).reason).toBe('You need “Install apps for others”. Ask a workspace admin.');
    expect(scopeOption('peer_chat', ctx(PEER, ['AppInstallScoped'])).enabled).toBe(true);
  });

  it('is not offered by an app that does not list chats', () => {
    expect(scopeOption('group_chat', { ...ctx(GROUP), scopes: ['workspace'] }).reason).toBe('This app cannot be installed this way.');
  });
});

describe('a chat scope', () => {
  const group: InstallScope = chatScopeOf(GROUP, 'alice');
  const peer: InstallScope = chatScopeOf(PEER, 'alice');

  it('names its members, as Users and SelfOnly do, and a page scope names nobody', () => {
    expect(namedMembers(group)).toEqual(['alice', 'bob', 'carol']);
    expect(namedMembers(peer)).toEqual(['alice', 'bob']);
    expect(namedMembers({ SelfOnly: 'alice' })).toEqual(['alice']);
    expect(namedMembers({ Node: 'n' })).toEqual([]);
    expect([group, peer, 'Workspace' as InstallScope, { SelfOnly: 'a' } as InstallScope].map(scopeKindOf)).toEqual(['group_chat', 'peer_chat', 'workspace', 'self']);
  });

  it('is keyed as the kernel keys it: a group by id, a direct chat by its two people in any order', async () => {
    expect(await scopeKeyOf(group, sha256Hex)).toBe('group:g-7');
    const ab: string = await scopeKeyOf(peer, sha256Hex);
    expect(ab).toBe(`peer:${createHash('sha256').update('alice\nbob').digest('hex').slice(0, 32)}`);
    expect(await scopeKeyOf({ PeerChat: { members: ['bob', 'alice'] } }, sha256Hex)).toBe(ab);
    expect(await scopeKeyOf({ Users: ['alice', 'bob'] }, sha256Hex)).toBe(`users:${ab.slice('peer:'.length)}`);
  });

  it('is recognised as its own chat and no other', () => {
    expect(scopeIsChat(group, GROUP, 'alice')).toBe(true);
    expect(scopeIsChat(group, { ...GROUP, groupId: 'g-8' }, 'alice')).toBe(false);
    expect(scopeIsChat(peer, PEER, 'alice')).toBe(true);
    expect(scopeIsChat(peer, PEER, 'bob')).toBe(false);
    expect(scopeIsChat(peer, { kind: 'peer_chat', peer: 'carol' }, 'alice')).toBe(false);
  });

  it('never shows on a page, though it reaches the member', () => {
    expect(covers(group, 'alice', 'n-1', [])).toBe(false);
    expect(covers({ Users: ['alice'] }, 'alice', 'n-1', [])).toBe(true);
  });

  it('says whom it reaches in plain words', () => {
    expect(scopeSentence(group, { people: null, pagesBelow: null }, () => null)).toBe('Everyone in this group chat: 3 people');
    expect(scopeSentence(peer, { people: null, pagesBelow: null }, () => null)).toBe('You and bob, in your chat');
  });

  it('is a shape the wire accepts, and a malformed one is not', () => {
    expect(isInstallScope(group) && isInstallScope(peer)).toBe(true);
    expect(isInstallScope({ GroupChat: { group_id: 'g', members: 'alice' } })).toBe(false);
    expect(isInstallScope({ PeerChat: { members: ['a', 'b'], extra: 1 } })).toBe(false);
  });
});

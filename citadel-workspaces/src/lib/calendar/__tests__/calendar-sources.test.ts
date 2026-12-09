/**
 * Which calendars a member sees, from the Calendar's installs: each scope reaches what the kernel
 * says it reaches, a page or chat reached twice is one source, the member's own events come first,
 * and a source keeps its colour however the list is filtered.
 */
import { describe, expect, it, vi } from 'vitest';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { accessibleSources, chatOfScope, contextSource, MINE_ID, sourceIdOf, TINTS, type CalendarSource, type PageInfo, type SourceInput } from '../sources/calendar-sources';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';

const PAGES: PageInfo[] = [
  { id: 'root', name: 'Company', parentId: null },
  { id: 'eng', name: 'Engineering', parentId: 'root' },
  { id: 'eng-1', name: 'Platform', parentId: 'eng' },
  { id: 'ops', name: 'Operations', parentId: 'root' },
];
const label = (chat: ChatPlace): string => (chat.kind === 'peer_chat' ? `Chat with ${chat.peer}` : `Group ${chat.groupId}`);
const input = (...scopes: InstallScope[]): SourceInput => ({ installs: scopes.map((scope: InstallScope) => ({ scope })), me: 'alice', pages: PAGES, chatLabel: label });
const ids = (sources: readonly CalendarSource[]): string[] => sources.map((s: CalendarSource) => s.id);

describe('the calendars a member can see', () => {
  it('a workspace install reaches every page they can open, after their own events', () => {
    expect(ids(accessibleSources(input('Workspace')))).toEqual(['mine', 'page:root', 'page:eng', 'page:eng-1', 'page:ops']);
  });

  it('a page install reaches its page; a page-and-below install its subtree; control: not the pages beside', () => {
    expect(ids(accessibleSources(input({ Node: 'eng' })))).toEqual(['mine', 'page:eng']);
    expect(ids(accessibleSources(input({ NodeTree: 'eng' })))).toEqual(['mine', 'page:eng', 'page:eng-1']);
    expect(ids(accessibleSources(input({ NodeTree: 'eng' })))).not.toContain('page:ops');
  });

  it('a page the member cannot open is never a source, whatever the install says', () => {
    expect(ids(accessibleSources(input({ Node: 'secret' }), ))).toEqual(['mine']);
  });

  it('just-for-me and chosen-people installs add no page, only the member\'s own events', () => {
    expect(ids(accessibleSources(input({ SelfOnly: 'alice' }, { Users: ['alice', 'bob'] })))).toEqual(['mine']);
  });

  it('each chat the Calendar was added to is one source, named as the member sees it', () => {
    const all: CalendarSource[] = accessibleSources(input(
      { GroupChat: { group_id: 'g1', members: ['alice', 'bob', 'carol'] } },
      { PeerChat: { members: ['bob', 'alice'] } },
      { PeerChat: { members: ['alice', 'bob'] } },
    ));
    expect(all.map((s: CalendarSource) => [s.id, s.kind, s.label])).toEqual([
      ['mine', 'mine', 'My own events'], ['group:g1', 'group_chat', 'Group g1'], ['peer:bob', 'peer_chat', 'Chat with bob'],
    ]);
  });

  it('a page reached by two installs is one source', () => {
    expect(ids(accessibleSources(input('Workspace', { Node: 'eng' })))).toEqual(ids(accessibleSources(input('Workspace'))));
  });

  it('gives each source its own colour, in order, and the same one on every reading', () => {
    const all: CalendarSource[] = accessibleSources(input('Workspace'));
    expect(all.map((s: CalendarSource) => s.tint)).toEqual(TINTS.slice(0, all.length));
    expect(accessibleSources(input('Workspace'))).toEqual(all);
  });
});

describe('the context the Calendar opened on', () => {
  it('names each kind of place by one id', () => {
    expect(sourceIdOf({ kind: 'page', nodeId: 'eng' })).toBe('page:eng');
    expect(sourceIdOf({ kind: 'mine' })).toBe(MINE_ID);
    expect(sourceIdOf({ kind: 'chat', chat: { kind: 'peer_chat', peer: 'bob' } })).toBe('peer:bob');
    expect(sourceIdOf({ kind: 'chat', chat: { kind: 'group_chat', groupId: 'g1', members: [] } })).toBe('group:g1');
  });

  it('is found among the sources; control: a place missing from them is the member\'s own calendar, said in a warning, not a crash', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    const all: CalendarSource[] = accessibleSources(input({ Node: 'eng' }));
    expect(contextSource({ kind: 'page', nodeId: 'eng' }, all).label).toBe('Engineering');
    expect(contextSource({ kind: 'page', nodeId: 'ops' }, all).id).toBe(MINE_ID);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('page:ops'));
    warn.mockRestore();
  });

  it('reads a chat install as the member sees it, and only a chat they are in', () => {
    expect(chatOfScope({ PeerChat: { members: ['alice', 'bob'] } }, 'alice')).toEqual({ kind: 'peer_chat', peer: 'bob' });
    expect(chatOfScope({ PeerChat: { members: ['bob', 'carol'] } }, 'alice')).toBeNull();
    expect(chatOfScope({ GroupChat: { group_id: 'g', members: ['alice', 'bob'] } }, 'alice')).toEqual({ kind: 'group_chat', groupId: 'g', members: ['bob'] });
    expect(chatOfScope({ GroupChat: { group_id: 'g', members: ['bob', 'carol'] } }, 'alice')).toBeNull();
    expect(chatOfScope('Workspace', 'alice')).toBeNull();
  });
});

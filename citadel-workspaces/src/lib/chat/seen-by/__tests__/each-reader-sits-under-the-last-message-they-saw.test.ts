/**
 * The "seen by" faces in a group or space chat: each person sits under the newest message they have
 * seen, so their face moves down as they read, and a row appears only where readers stop. Who may
 * appear is decided here, once: members now, never the viewer, never someone with no known place.
 */
import { describe, it, expect } from 'vitest';
import { placeReaders, type HeldMessage, type SeenByReader } from '../seen-by-placement';
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';

const member = (username: string, displayName: string): RosterEntry => ({ username, displayName, online: null });
const roster: RosterEntry[] = [member('ada', 'Ada Lovelace'), member('bob', 'Bob Byte'), member('cy', 'Cy Press'), member('dee', '')];
const held: HeldMessage[] = [
  { id: 'm1', author: 'ada' }, { id: 'm2', author: 'bob' }, { id: 'm3', author: 'cy' }, { id: 'm4', author: 'bob' }, { id: 'm5', author: null },
];
const place = (cursors: [string, string][], members: RosterEntry[] | null = roster, messages: HeldMessage[] = held): ReadonlyMap<string, readonly SeenByReader[]> =>
  placeReaders({ messages, cursors: new Map(cursors), members, selfUsername: 'ada' });
const names = (placed: ReadonlyMap<string, readonly SeenByReader[]>): Record<string, string[]> =>
  Object.fromEntries([...placed].map(([id, readers]) => [id, readers.map((r: SeenByReader): string => r.username)]));

describe('where each reader sits', () => {
  it('puts each reader under the newest message they have seen, one row per stopping point', () => {
    expect(names(place([['bob', 'm3'], ['cy', 'm5']]))).toEqual({ m3: ['bob'], m5: ['cy'] });
  });

  it('moves a reader down as their cursor moves, leaving no row behind', () => {
    expect(names(place([['cy', 'm1']]))).toEqual({ m1: ['cy'] });
    expect(names(place([['cy', 'm4']]))).toEqual({ m4: ['cy'] });
  });

  it('never shows the viewer', () => {
    expect(names(place([['ada', 'm5'], ['bob', 'm5']]))).toEqual({ m5: ['bob'] });
  });

  it('shows only people who are members now, and nobody while the members are unknown', () => {
    expect(names(place([['gone', 'm5'], ['bob', 'm5']]))).toEqual({ m5: ['bob'] });
    expect(place([['bob', 'm5']], null).size).toBe(0);
  });

  it('places nobody whose cursor names a message this tab does not hold', () => {
    expect(place([['bob', 'older-page']]).size).toBe(0);
  });

  it('does not say a writer saw their own words: they sit under the newest message by someone else', () => {
    // bob read up to his own m4: he has seen cy's m3, the last thing he did not write.
    expect(names(place([['bob', 'm4']]))).toEqual({ m3: ['bob'] });
    // Nothing before his own messages but his own: nowhere to sit.
    expect(place([['bob', 'm2']], roster, [{ id: 'm2', author: 'bob' }]).size).toBe(0);
  });

  it('orders the readers at one message most recent first (the cursors map is oldest move first)', () => {
    expect(names(place([['bob', 'm5'], ['cy', 'm5'], ['dee', 'm5']]))).toEqual({ m5: ['dee', 'cy', 'bob'] });
  });

  it('names a reader by display name, falling back to the username', () => {
    const at: readonly SeenByReader[] = place([['bob', 'm5'], ['dee', 'm5']]).get('m5') ?? [];
    expect(at).toEqual([{ username: 'dee', name: 'dee' }, { username: 'bob', name: 'Bob Byte' }]);
  });
});

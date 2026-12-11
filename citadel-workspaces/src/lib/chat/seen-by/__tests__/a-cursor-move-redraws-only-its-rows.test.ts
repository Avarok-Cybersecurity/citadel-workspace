/**
 * A big space has hundreds of members and thousands of messages: one cursor moving must wake only the
 * rows it changed (the message the reader left and the one they reached), and a row whose readers
 * are unchanged keeps the very same array, so a row reading it with useSyncExternalStore does not render.
 */
import { describe, it, expect } from 'vitest';
import { seenByStore, type SeenByPort, type SeenBySource } from '../seen-by-store';
import type { HeldMessage, SeenByReader } from '../seen-by-placement';
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';

type FakeSource = SeenBySource & { move(member: string, upto: string): void; listening(): number };

function fakeSource(messages: HeldMessage[], members: RosterEntry[]): FakeSource {
  const cursors: Map<string, string> = new Map();
  const listeners: Set<() => void> = new Set();
  return {
    messages: (): readonly HeldMessage[] => messages,
    cursors: (): ReadonlyMap<string, string> => cursors,
    members: (): readonly RosterEntry[] | null => members,
    self: (): string => 'u0',
    subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return (): void => { listeners.delete(listener); }; },
    listening: (): number => listeners.size,
    move: (member: string, upto: string): void => {
      cursors.delete(member);
      cursors.set(member, upto);
      for (const l of listeners) l();
    },
  };
}

const messages: HeldMessage[] = Array.from({ length: 3000 }, (_: unknown, i: number): HeldMessage => ({ id: `m${i}`, author: 'writer' }));
const members: RosterEntry[] = Array.from({ length: 400 }, (_: unknown, i: number): RosterEntry => ({ username: `u${i}`, displayName: `User ${i}`, online: null }));

describe('the seen-by store', () => {
  it('wakes only the rows a move changed, and keeps every other row the same array', () => {
    const source: FakeSource = fakeSource(messages, members);
    for (let i: number = 0; i < 400; i += 1) source.move(`u${i}`, `m${2990 + (i % 5)}`);
    const store: SeenByPort = seenByStore(source);
    const woken: string[] = [];
    const ids: string[] = ['m2990', 'm2991', 'm2992', 'm2993', 'm2994', 'm2999'];
    for (const id of ids) store.subscribe(id, (): void => { woken.push(id); });
    const before: Map<string, readonly SeenByReader[]> = new Map(ids.map((id: string) => [id, store.at(id)]));

    source.move('u7', 'm2999');

    expect(woken.sort()).toEqual(['m2992', 'm2999']);
    expect(store.at('m2999').map((r: SeenByReader) => r.username)).toEqual(['u7']);
    for (const id of ['m2990', 'm2991', 'm2993', 'm2994']) expect(store.at(id)).toBe(before.get(id));
  });

  it('places the readers once for a whole render of unsubscribed rows', () => {
    const source: FakeSource = fakeSource(messages, members);
    let reads: number = 0;
    const counted: SeenBySource = { ...source, cursors: (): ReadonlyMap<string, string> => { reads += 1; return source.cursors(); } };
    const store: SeenByPort = seenByStore(counted);
    for (const m of messages) store.at(m.id);
    expect(reads).toBe(1);
  });

  it('gives the same empty array for a message nobody stopped at', () => {
    const store: SeenByPort = seenByStore(fakeSource(messages, members));
    expect(store.at('m1')).toBe(store.at('m2'));
    expect(store.at('m1')).toEqual([]);
  });

  it('stops listening to its source when the last row leaves', async () => {
    const source: FakeSource = fakeSource(messages, members);
    const store: SeenByPort = seenByStore(source);
    const stopA: () => void = store.subscribe('m1', (): void => undefined);
    const stopB: () => void = store.subscribe('m2', (): void => undefined);
    expect(source.listening()).toBe(1);
    stopA();
    expect(source.listening()).toBe(1);
    stopB();
    expect(source.listening()).toBe(0);
    // Read on demand while nobody listens, so a row mounting later starts from the truth.
    source.move('u3', 'm5');
    await Promise.resolve();
    expect(store.at('m5').map((r: SeenByReader) => r.username)).toEqual(['u3']);
    source.move('u3', 'm6');
    await Promise.resolve();
    expect(store.at('m5')).toEqual([]);
  });
});

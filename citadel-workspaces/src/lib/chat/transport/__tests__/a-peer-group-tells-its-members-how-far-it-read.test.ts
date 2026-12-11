/**
 * A peer group has no server that keeps read positions, so members tell each other over the
 * group's own wire. Here: a member's position places their face, a non-member's is dropped, a
 * withdrawal takes the face away; the reader's own position goes out paced, never while receipts
 * are off, and is taken back once when they are turned off.
 *
 * MOCKS, and why: the IO port is replaced (it is the socket and the group store); the positions
 * are held in a real ChannelSignals and filed by the real applyGroupRead, and the clock is manual.
 */
import { describe, it, expect } from 'vitest';
import type { Clock } from '@/lib/host-ports/clock';
import { createChannelSignals, type ChannelSignal, type ChannelSignals } from '@/lib/group-conversations/channel-signals';
import { applyGroupRead } from '@/lib/group-conversations/group-reads';
import type { GroupMember } from '@/types/group';
import type { GroupMessage } from '@/types/workspace-entities';
import type { SeenByReader } from '@/lib/chat/seen-by/seen-by-placement';
import { PEER_READ_AWAY_GAP_MS, peerGroupReadCursor, peerGroupSeenBy } from '../peer-group-signals';
import type { PeerGroupChatIO } from '../peer-group-chat-io';
import type { ChatSelf } from '../chat-transport';
import { READ_CURSOR_GAP_MS, type ReadCursor } from '../node-read-cursor';
import type { SeenByPort } from '@/lib/chat/seen-by/seen-by-store';

const GROUP: string = '11:5';
const SELF: ChatSelf = { cid: 1n, username: 'workspace-id-of-ada', displayName: 'Ada' };
const member = (cid: bigint, username: string): GroupMember => ({ cid, username, roleId: 'member', joinedAt: 0 });
const MEMBERS: GroupMember[] = [member(1n, 'ada'), member(2n, 'bob'), member(3n, 'cy')];
const message = (id: string, sender: bigint): GroupMessage => ({
  id, group_id: GROUP, sender_id: sender.toString(), sender_name: 'x', message_type: 'Text', content: id,
  timestamp: 1n, reply_to: null, reply_count: 0, mentions: [], edited_at: null,
});

// `away` off unless a case says otherwise: most cases are about receipts, not the backlog of someone away.
function world(receipts: { on: boolean }, away: { on: boolean } = { on: false }): { io: PeerGroupChatIO; signals: ChannelSignals; sent: (string | null)[]; messages: GroupMessage[] } {
  const signals: ChannelSignals = createChannelSignals();
  const messages: GroupMessage[] = [message('m1', 2n), message('m2', 1n), message('m3', 3n)];
  const sent: (string | null)[] = [];
  const io: PeerGroupChatIO = {
    log: { messages: (): readonly GroupMessage[] => messages, hasMore: (): boolean => false, subscribe: (): (() => void) => (): void => undefined },
    restore: async (): Promise<void> => undefined,
    send: async (): Promise<void> => undefined,
    react: async (): Promise<void> => undefined,
    share: async (): Promise<void> => undefined,
    markRead: (): void => undefined,
    focus: (): (() => void) => (): void => undefined,
    members: (): readonly GroupMember[] => MEMBERS,
    subscribeMembers: (): (() => void) => (): void => undefined,
    reads: {
      cursors: (): ReadonlyMap<string, string> => signals.cursors(GROUP),
      subscribe: (l: () => void): (() => void) => signals.subscribe(GROUP, (s: ChannelSignal): void => { if (s.kind === 'cursors') l(); }),
    },
    sendRead: async (name: string, upto: string | null): Promise<void> => {
      sent.push(upto);
      if (upto === null) signals.withdrawCursor(GROUP, name);
      else signals.moveCursor(GROUP, { member: name, upto_message_id: upto });
    },
    privacy: () => ({ sendReadReceipts: receipts.on }),
    holdsForAway: (): boolean => away.on,
    transfers: { acceptTransfer: async (): Promise<void> => undefined, declineTransfer: async (): Promise<void> => undefined, cancelTransfer: async (): Promise<void> => undefined },
  };
  return { io, signals, sent, messages };
}

/** Time that moves only when the test says; timers fire in due order. */
class ManualClock implements Clock {
  private time: number = 0;
  private timers: { due: number; fn: () => void }[] = [];
  now(): number { return this.time; }
  after(ms: number, fn: () => void): () => void {
    const timer: { due: number; fn: () => void } = { due: this.time + ms, fn };
    this.timers.push(timer);
    return (): void => { this.timers = this.timers.filter((t) => t !== timer); };
  }
  advance(ms: number): void {
    this.time += ms;
    const due: { due: number; fn: () => void }[] = this.timers.filter((t) => t.due <= this.time).sort((a, b) => a.due - b.due);
    this.timers = this.timers.filter((t) => t.due > this.time);
    for (const t of due) t.fn();
  }
}

const usernames = (readers: readonly SeenByReader[]): string[] => readers.map((r: SeenByReader): string => r.username);
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('the faces in a peer group', () => {
  it('come from members\' positions on the wire, never a non-member\'s, and go when withdrawn', () => {
    const { io, signals } = world({ on: true });
    const seen: SeenByPort = peerGroupSeenBy(io, SELF);
    applyGroupRead(signals, MEMBERS, { groupId: GROUP, readerCid: 2n, upto: 'm3' });
    applyGroupRead(signals, MEMBERS, { groupId: GROUP, readerCid: 9n, upto: 'm3' });
    expect(usernames(seen.at('m3'))).toEqual(['bob']);
    // Not held at all, not only not drawn: a non-member's claim never enters the group's positions.
    expect([...signals.cursors(GROUP).keys()]).toEqual(['bob']);
    applyGroupRead(signals, MEMBERS, { groupId: GROUP, readerCid: 2n, upto: null });
    return settle().then((): void => { expect(seen.at('m3')).toEqual([]); });
  });

  it('do not say a writer saw their own words, and never show the reader', async () => {
    const { io, signals } = world({ on: true });
    const seen: SeenByPort = peerGroupSeenBy(io, SELF);
    applyGroupRead(signals, MEMBERS, { groupId: GROUP, readerCid: 3n, upto: 'm3' });
    signals.moveCursor(GROUP, { member: 'ada', upto_message_id: 'm3' });
    expect(usernames(seen.at('m2'))).toEqual(['cy']);
    expect(seen.at('m3')).toEqual([]);
  });
});

describe('the reader\'s own position', () => {
  it('goes out paced, the newest message once per gap', async () => {
    const { io, sent } = world({ on: true });
    const clock: ManualClock = new ManualClock();
    const cursor: ReadCursor = peerGroupReadCursor(io, SELF, clock, (): void => undefined);
    cursor.read();
    await settle();
    cursor.read();
    clock.advance(READ_CURSOR_GAP_MS);
    expect(sent).toEqual(['m3']);
  });

  it('does not go out late, from a paced write, once read receipts are turned off', async () => {
    const receipts: { on: boolean } = { on: true };
    const { io, sent, messages } = world(receipts);
    const clock: ManualClock = new ManualClock();
    const cursor: ReadCursor = peerGroupReadCursor(io, SELF, clock, (): void => undefined);
    cursor.read();
    await settle();
    messages.push(message('m4', 2n));
    cursor.read();
    receipts.on = false;
    clock.advance(READ_CURSOR_GAP_MS);
    await settle();
    expect(sent).toEqual(['m3']);
  });

  it('never goes out while read receipts are off, and is taken back once when they are turned off', async () => {
    const receipts: { on: boolean } = { on: false };
    const { io, sent } = world(receipts);
    const clock: ManualClock = new ManualClock();
    const cursor: ReadCursor = peerGroupReadCursor(io, SELF, clock, (): void => undefined);
    cursor.read();
    await settle();
    expect(sent).toEqual([]);
    receipts.on = true;
    cursor.read();
    await settle();
    receipts.on = false;
    cursor.read();
    await settle();
    cursor.read();
    await settle();
    expect(sent).toEqual(['m3', null]);
  });
});

describe('the reader\'s position while a member is away', () => {
  it('goes out at most once per 30 s, since each one held for them takes a slot of their backlog', async () => {
    const { io, sent, messages } = world({ on: true }, { on: true });
    const clock: ManualClock = new ManualClock();
    const cursor: ReadCursor = peerGroupReadCursor(io, SELF, clock, (): void => undefined);
    cursor.read();
    await settle();
    messages.push(message('m4', 2n));
    cursor.read();
    clock.advance(READ_CURSOR_GAP_MS);
    await settle();
    expect(sent).toEqual(['m3']);
    clock.advance(PEER_READ_AWAY_GAP_MS - READ_CURSOR_GAP_MS);
    await settle();
    expect(sent).toEqual(['m3', 'm4']);
  });

  it('goes out only when it names a newer message than the one already given', async () => {
    const { io, sent, signals } = world({ on: true }, { on: true });
    signals.moveCursor(GROUP, { member: 'ada', upto_message_id: 'm3' });
    const clock: ManualClock = new ManualClock();
    const cursor: ReadCursor = peerGroupReadCursor(io, SELF, clock, (): void => undefined);
    cursor.read();
    cursor.read();
    clock.advance(PEER_READ_AWAY_GAP_MS);
    await settle();
    expect(sent).toEqual([]);
  });
});

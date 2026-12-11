/**
 * A peer group's read positions, built from its IO port and the reader: whose face sits under which
 * message, and how far the reader tells the group they have read.
 *
 * Everyone is named by the username the group's member list gives their cid, the reader included,
 * so a position is filed, placed and skipped under one name. The reader's own position goes out
 * paced as a node channel's does (node-read-cursor: one write per gap, the newest target), and only
 * while they send read receipts; a reader who stops takes back the position they gave, once.
 */
import type { Clock } from '@/lib/host-ports/clock';
import type { GroupMessage } from '@/types/workspace-entities';
import type { GroupMember } from '@/types/group';
import type { GroupMessageEvent } from '@/lib/group-messaging-manager';
import { peerDisplayName } from '@/lib/peer-display';
import { seenByStore, type SeenByPort } from '@/lib/chat/seen-by/seen-by-store';
import type { HeldMessage } from '@/lib/chat/seen-by/seen-by-placement';
import type { RosterEntry } from './read-receipts';
import { readCursor, type ReadCursor } from './node-read-cursor';
import type { PeerGroupChatIO } from './peer-group-chat-io';
import type { ChatSelf } from './chat-transport';

const DECIMAL_CID: RegExp = /^\d+$/;

function usernameOf(members: readonly GroupMember[], cid: bigint): string | null {
  return members.find((m: GroupMember): boolean => m.cid === cid)?.username ?? null;
}

/** A peer group message's `sender_id` is its writer's cid, in decimal. */
function authorOf(members: readonly GroupMember[], message: GroupMessage): string | null {
  return DECIMAL_CID.test(message.sender_id) ? usernameOf(members, BigInt(message.sender_id)) : null;
}

export function peerGroupSeenBy(io: PeerGroupChatIO, self: ChatSelf): SeenByPort {
  return seenByStore({
    messages: (): readonly HeldMessage[] => {
      const members: readonly GroupMember[] = io.members();
      return io.log.messages().map((m: GroupMessage): HeldMessage => ({ id: m.id, author: authorOf(members, m) }));
    },
    cursors: (): ReadonlyMap<string, string> => io.reads.cursors(),
    members: (): readonly RosterEntry[] => io.members().map((m: GroupMember): RosterEntry => ({ username: m.username, displayName: peerDisplayName({ cid: m.cid, username: m.username }), online: null })),
    self: (): string | null => usernameOf(io.members(), self.cid),
    subscribe: (listener: () => void): (() => void) => {
      const stops: (() => void)[] = [
        io.reads.subscribe(listener),
        io.subscribeMembers(listener),
        io.log.subscribe((event: GroupMessageEvent): void => { if (event.type !== 'message_reacted' && event.type !== 'message_edited') listener(); }),
      ];
      return (): void => { for (const stop of stops) stop(); };
    },
  });
}

export function peerGroupReadCursor(io: PeerGroupChatIO, self: ChatSelf | null, clock: Clock, report: (error: unknown) => void): ReadCursor {
  if (self === null) return { read: (): void => undefined };
  const me = (): string | null => usernameOf(io.members(), self.cid);
  const sends = (): boolean => io.privacy().sendReadReceipts;
  const paced: ReadCursor = readCursor({
    clock, report,
    newest: (): string | null => io.log.messages().at(-1)?.id ?? null,
    held: (): string | null => { const name: string | null = me(); return name === null ? null : io.reads.cursors().get(name) ?? null; },
    sendsReceipts: (): boolean => sends() && me() !== null,
    write: (upto: string): Promise<void> => {
      const name: string | null = me();
      return name === null ? Promise.resolve() : io.sendRead(name, upto);
    },
  });
  let withdrawing: boolean = false;
  return {
    read: (): void => {
      if (sends()) { paced.read(); return; }
      const name: string | null = me();
      if (name === null || withdrawing || !io.reads.cursors().has(name)) return;
      // Receipts were turned off after the group was told a position: take it back, once.
      withdrawing = true;
      io.sendRead(name, null).catch(report).finally((): void => { withdrawing = false; });
    },
  };
}

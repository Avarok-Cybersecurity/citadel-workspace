/**
 * Where a peer group's transport meets the peer wire and the local stores: the only module of its
 * own that does, so peer-group-transport is tested with this port replaced and nothing else.
 */
import { markChannelOpen } from '@/lib/group-conversations/open-channel';
import { restoreGroupTranscript } from '@/lib/group-conversations/group-transcript-store';
import { sendGroupMessageAnywhere } from '@/lib/group-conversations/send-group-message';
import { reactInGroup } from '@/lib/group-conversations/group-reactions';
import { sendGroupFile } from '@/lib/group-conversations/send-group-file';
import { getGroups, updateGroups } from '@/lib/group-conversations/group-store';
import { markGroupRead } from '@/lib/group-conversations/mark-group-read';
import { fileTransferService } from '@/lib/file-transfer';
import type { GroupConversation, GroupMember } from '@/types/group';
import { groupLog } from './group-log';
import { peerGroupReads, restoreGroupReads, sendGroupRead } from '@/lib/group-conversations/group-reads';
import type { ChannelSignal } from '@/lib/group-conversations/channel-signals';
import { subscribeToGroups } from '@/lib/group-conversations/group-store';
import { groupHoldsForAway } from '@/lib/group-conversations/group-send-outcomes';
import { getPrivacySettings, type PrivacySettings } from '@/lib/privacy-settings';
import type { GroupLog } from './group-history';

/** What a peer group's adapter asks of the peer wire and the local stores. */
export interface PeerGroupChatIO {
  readonly log: GroupLog;
  restore(): Promise<void>;
  /** `messageId` is minted at Send, so the bubble shown then is the message the members get. */
  send(messageId: string, content: string, reply_to: string | null): Promise<void>;
  react(messageId: string, emoji: string): Promise<void>;
  share(file: File): Promise<void>;
  markRead(): void;
  focus(): () => void;
  /** The group's members as the roster holds them now. */
  members(): readonly GroupMember[];
  /** Fires when the group's member list changes. */
  subscribeMembers(listener: () => void): () => void;
  /** How far each member has read, by username, in the order they last moved (group-reads). */
  readonly reads: {
    cursors(): ReadonlyMap<string, string>;
    subscribe(listener: () => void): () => void;
  };
  /** Tells the members how far `self` has read, or withdraws it (null). */
  sendRead(selfUsername: string, upto: string | null): Promise<void>;
  privacy(): Pick<PrivacySettings, 'sendReadReceipts'>;
  /** Whether the server holds the group's sends for a member who is away (group-send-outcomes). */
  holdsForAway(): boolean;
  readonly transfers: Pick<typeof fileTransferService, 'acceptTransfer' | 'declineTransfer' | 'cancelTransfer'>;
}

export function peerGroupChatIO(groupId: string): PeerGroupChatIO {
  const members = (): readonly GroupMember[] => getGroups().find((g: GroupConversation): boolean => g.id === groupId)?.members ?? [];
  return {
    log: groupLog(groupId),
    restore: async (): Promise<void> => { await Promise.all([restoreGroupTranscript(groupId), restoreGroupReads(groupId)]); },
    send: (messageId: string, content: string, reply_to: string | null): Promise<void> => sendGroupMessageAnywhere(groupId, messageId, content, reply_to ?? undefined),
    react: (messageId: string, emoji: string): Promise<void> => reactInGroup(groupId, messageId, emoji),
    share: async (file: File): Promise<void> => { await sendGroupFile(groupId, file); },
    markRead: (): void => updateGroups((prev: GroupConversation[]): GroupConversation[] => markGroupRead(prev, groupId)),
    focus: (): (() => void) => markChannelOpen(groupId),
    members,
    // The store tells of every change to every group; only a new member list for this one is passed on.
    subscribeMembers: (listener: () => void): (() => void) => {
      let held: readonly GroupMember[] = members();
      return subscribeToGroups((): void => {
        const now: readonly GroupMember[] = members();
        if (now !== held) { held = now; listener(); }
      });
    },
    reads: {
      cursors: (): ReadonlyMap<string, string> => peerGroupReads.cursors(groupId),
      subscribe: (listener: () => void): (() => void) =>
        peerGroupReads.subscribe(groupId, (signal: ChannelSignal): void => { if (signal.kind === 'cursors') listener(); }),
    },
    sendRead: (selfUsername: string, upto: string | null): Promise<void> => sendGroupRead(groupId, selfUsername, upto),
    privacy: (): Pick<PrivacySettings, 'sendReadReceipts'> => getPrivacySettings(),
    holdsForAway: (): boolean => groupHoldsForAway(groupId),
    transfers: fileTransferService,
  };
}

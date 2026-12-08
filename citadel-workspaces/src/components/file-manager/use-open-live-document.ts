/**
 * A Documents folder entry (lib/revfs/live-documents.ts) opens its live document in the chat it
 * belongs to, never a copy: a peer storage's entries in the chat with that peer, the account's own
 * storage's in the scratchpad. Null where the entry's chat cannot be named here.
 */
import { useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import type { RevfsNode } from '@/types/revfs-types';
import type { ChatPlace } from '@/lib/chat/recent/chat-place';
import type { StorageRef } from '@/lib/file-manager-location';
import { chatDestination, type ChatDestination, type ChatNames } from './chat-destination';
import { useChatNames } from './recent/use-chat-names';
import { useOpenInChat } from './recent/use-open-in-chat';
import type { StoragePeer } from './storage-peers';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';

function chatOf(storage: StorageRef, myCid: bigint | null): ChatPlace | null {
  if (storage.kind === 'peer') return { kind: 'peer', cid: storage.cid };
  return storage.kind === 'server' && myCid !== null ? { kind: 'scratchpad', cid: myCid } : null;
}

/** Opens the entry in its chat; false when its chat is not known, which the caller says. */
export function useOpenLiveDocument(storage: StorageRef, myCid: bigint | null, peers: readonly StoragePeer[]): (node: RevfsNode) => boolean {
  const names: ChatNames = useChatNames(peers);
  const open: (destination: ChatDestination) => void = useOpenInChat();
  const { pathname, search } = useLocation();
  return useCallback((node: RevfsNode): boolean => {
    const place: ChatPlace | null = chatOf(storage, myCid);
    const meta: RevfsNode['fileMetadata'] = node.fileMetadata;
    const destination: ChatDestination | null = place === null || meta === undefined
      ? null
      : chatDestination(place, { kind: 'document', id: meta.fileId, title: meta.fileName }, names, { pathname, search });
    if (destination === null) return false;
    open(destination);
    return true;
  }, [storage, myCid, names, open, pathname, search]);
}

/**
 * Opens the entry, or says its chat is not known yet: the names a chat's address is written from
 * (the peer list, the account's own username) load after the folder can be listed, so trying again
 * once they have is the way out.
 */
export function openLiveOrSay(node: RevfsNode, openLive: (node: RevfsNode) => boolean): void {
  if (openLive(node)) return;
  recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { openLiveOrSay(node, openLive); } }), {
    title: `"${node.name}" could not be opened yet`,
    description: 'It opens in its chat, which is still loading here. Try again in a moment.',
  });
}

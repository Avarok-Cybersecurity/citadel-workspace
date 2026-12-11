import { useEffect, useReducer } from 'react';
import { useRegisteredPeers, type RegisteredPeer } from '@/hooks/use-registered-peers';
import { onRosterChange } from '@/lib/on-roster-change';
import { isPlaceholderName, peerDisplayName } from '@/lib/peer-display';
import { workspacePeerWithCid } from '@/lib/workspace-peers';

export interface ChatPerson {
  /** For reading. A short handle while nothing knows the person. */
  readonly name: string;
  /** What their picture, shares and requests are addressed by; undefined until a list knows it. */
  readonly username: string | undefined;
}

/**
 * Who the open chat is with, by CID, from what is listed NOW: a contact, else a colleague not yet
 * connected. `linkName` is what the address carries (`p2pUser=`). It was written when the chat was
 * opened, so it only fills in until a list knows the person: one opened before the lists had
 * loaded kept "Peer JCPP70" in the header beside a sidebar row reading "Fred Braun".
 */
export function useChatPeer(cid: bigint | undefined, linkName: string | null): ChatPerson {
  const { registeredPeers } = useRegisteredPeers();
  const [, reread] = useReducer((n: number): number => n + 1, 0);
  useEffect((): (() => void) => onRosterChange(reread), []);

  if (cid === undefined) return { name: '', username: undefined };
  const known: (string | undefined | null)[] = [
    registeredPeers.find((p: RegisteredPeer): boolean => p.cid === cid.toString())?.username,
    workspacePeerWithCid(cid)?.username,
    linkName,
  ];
  const username: string | undefined = known.find((name): name is string => !isPlaceholderName(name));
  return { name: peerDisplayName({ cid, username }), username };
}

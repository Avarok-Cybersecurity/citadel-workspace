/**
 * The peer's name while the agent dials them (lib/agent-supervisor/link-wait.ts), for a direct
 * message of this session's; null otherwise. Re-read each time the supervisor reports a change.
 */
import { useEffect, useState } from 'react';
import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import { eventEmitter } from '@/lib/event-emitter';
import { SUPERVISOR_STATUS_EVENT } from '@/lib/agent-supervisor/status';
import { awaitsLink } from '@/lib/agent-supervisor/link-wait';
import { listedPeerUsername } from '@/lib/member-names';
import { peerDisplayName } from '@/lib/peer-display';

/** The recipient of a message to `peerCid`, by the name the chat's header shows. */
export function recipientName(peerCid: bigint): string {
  const username: string | undefined = listedPeerUsername(peerCid);
  return username === undefined ? 'the other person' : peerDisplayName({ cid: peerCid, username });
}

/** Who a message to `peerCid` waits for while the agent dials them; null while it does not. */
export function linkWaitFor(sessionCid: bigint | undefined, peerCid: bigint | undefined): string | null {
  if (sessionCid === undefined || peerCid === undefined || !awaitsLink(sessionCid, peerCid)) return null;
  return recipientName(peerCid);
}

export function useLinkWait(message: PaneMessage): string | null {
  const [sender, recipient] = [message.sender_cid, message.recipient_cid];
  const [name, setName] = useState<string | null>(() => linkWaitFor(sender, recipient));
  useEffect(() => {
    const refresh = (): void => setName(linkWaitFor(sender, recipient));
    refresh();
    return eventEmitter.on(SUPERVISOR_STATUS_EVENT, refresh) as () => void;
  }, [sender, recipient]);
  return name;
}

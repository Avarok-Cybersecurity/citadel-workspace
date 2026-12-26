/**
 * Who in the workspace is online, as this tab knows it now: the reader from their own session
 * (`ownPresence`), everyone else from the registry (`isMemberOnline`). The returned function is a new
 * one each time either may have changed, so what was counted or drawn with it is counted again.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSelfName } from '@/hooks/use-self-name';
import { deviceOnline } from '@/lib/device-online';
import { eventEmitter } from '@/lib/event-emitter';
import { isMemberOnline, ownPresence } from '@/lib/presence';
import { websocketService } from '@/lib/websocket-service';

export type MemberPresence = (memberId: string) => boolean | null;

export function useMemberPresence(): MemberPresence {
  const { username, cid } = useSelfName();
  const [heard, setHeard] = useState<number>(0);
  useEffect(() => {
    const bump: () => void = (): void => setHeard((n: number): number => n + 1);
    eventEmitter.on('p2p:peers-updated', bump);
    eventEmitter.on('websocket-disconnected', bump);
    const unfollow: () => void = deviceOnline.subscribe(bump);
    return (): void => {
      unfollow();
      eventEmitter.off('p2p:peers-updated', bump);
      eventEmitter.off('websocket-disconnected', bump);
    };
  }, []);
  return useCallback(
    (memberId: string): boolean | null => (memberId === username ? ownPresence(cid, websocketService.canSendRequests()) : isMemberOnline(memberId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `heard` is the re-read trigger
    [username, cid, heard],
  );
}

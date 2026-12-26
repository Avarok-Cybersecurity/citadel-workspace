/**
 * Who this tab is, for calling: the same answer the messenger beside it gets.
 *
 * It read the connection's identity (`connectionManager.getConnectionInfo()`), polled every 2 s,
 * which settles after the tab's own. On a phone, a conversation opened by a full page load sent a
 * chat message at 5.9 s while Start call at the same moment said "The call system could not
 * start", and the callee's side said "Missed an incoming call" (live audit D13). So it asks the
 * authority (`getCurrentCid`, instanceManager first), when mounted and whenever the tab's identity
 * changes. The poll stays as a backstop: the stored fallbacks behind the authority settle without
 * that event.
 */
import { useEffect, useState } from 'react';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { eventEmitter } from '@/lib/event-emitter';

const BACKSTOP_POLL_MS: number = 2000;

export function useCallIdentity(): bigint | null {
  const [selfCid, setSelfCid] = useState<bigint | null>(null);
  useEffect(() => {
    let live: boolean = true;
    // Reads can overlap (an event during a poll's await); only the newest one's answer is kept.
    let asked: number = 0;
    const read = (): void => {
      const mine: number = ++asked;
      void getCurrentCid().then((cid: bigint | null): void => {
        if (live && mine === asked) setSelfCid(cid);
      });
    };
    read();
    const off: () => void = eventEmitter.on('instance:cid-changed', read);
    const timer: number = window.setInterval(read, BACKSTOP_POLL_MS);
    return (): void => {
      live = false;
      off();
      window.clearInterval(timer);
    };
  }, []);
  return selfCid;
}

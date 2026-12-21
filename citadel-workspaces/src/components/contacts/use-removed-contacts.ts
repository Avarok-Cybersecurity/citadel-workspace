/**
 * The removed contacts this tab's session has yet to be shown (lib/contacts-removed), and the
 * two things the person can do: send a contact a new request, or close the notice.
 */
import { useCallback, useEffect, useState } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { CONTACTS_REMOVED_EVENT, dismiss, pendingFor } from '@/lib/contacts-removed/pending';
import type { RemovedContactNotice } from '@/lib/contacts-removed/read';
import { p2pRegistrationService } from '@/lib/p2p-registration-service';
import { rosterUsername } from '@/lib/roster-peer-name';
import { useSessionCid } from '@/components/notification/use-session-notifications';

export interface RemovedContacts {
  readonly removed: readonly RemovedContactNotice[];
  readonly asked: ReadonlySet<bigint>;
  readonly askAgain: (peerCid: bigint) => void;
  readonly close: () => void;
}

/** A notice with no name takes the one the roster still knows, if any. */
function named(contact: RemovedContactNotice): RemovedContactNotice {
  return contact.peerUsername !== null ? contact : { ...contact, peerUsername: rosterUsername(contact.peerCid) };
}

export function useRemovedContacts(): RemovedContacts {
  const sessionCid: string | null = useSessionCid();
  const cid: bigint | null = sessionCid === null ? null : BigInt(sessionCid);
  const [removed, setRemoved] = useState<RemovedContactNotice[]>([]);
  const [asked, setAsked] = useState<ReadonlySet<bigint>>(new Set<bigint>());

  useEffect(() => {
    if (cid === null) return undefined;
    const read: () => void = (): void => setRemoved(pendingFor(cid).map(named));
    const changed: (which: unknown) => void = (which: unknown): void => { if (which === cid) read(); };
    read();
    eventEmitter.on(CONTACTS_REMOVED_EVENT, changed);
    return (): void => { eventEmitter.off(CONTACTS_REMOVED_EVENT, changed); };
  }, [cid]);

  const askAgain: (peerCid: bigint) => void = useCallback((peerCid: bigint): void => {
    setAsked((before: ReadonlySet<bigint>): ReadonlySet<bigint> => new Set<bigint>([...before, peerCid]));
    p2pRegistrationService.registerPeer(peerCid).catch((err: unknown): void => {
      console.error('[contacts-removed] the new request was not sent:', err);
      setAsked((before: ReadonlySet<bigint>): ReadonlySet<bigint> => new Set<bigint>([...before].filter((c: bigint): boolean => c !== peerCid)));
    });
  }, []);

  const close: () => void = useCallback((): void => {
    if (cid !== null) dismiss(cid);
    setRemoved([]);
    setAsked(new Set<bigint>());
  }, [cid]);

  return { removed, asked, askAgain, close };
}

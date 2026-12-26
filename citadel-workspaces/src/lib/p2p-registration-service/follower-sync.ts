/** A follower tab hears of a new contact from the leader's broadcast, not from the agent's answer itself. */
import { eventEmitter } from '../event-emitter';
import { instanceManager } from '../multi-instance';
import { debugLog } from '@/lib/debug-config';
import type { BroadcastStateSyncData } from '@/types/ws-message-types';
import { peerRecord } from './peer-record';
import type { Peer } from './types';

export type RegisteredHere = (peerCid: bigint, peerUsername: string, isOutgoing?: boolean, isIncoming?: boolean) => void;

export function followRegisteredPeers(registered: RegisteredHere): void {
  eventEmitter.on('broadcast-state-sync', (raw: unknown) => {
    const data: BroadcastStateSyncData = raw as BroadcastStateSyncData;
    if (data?.type === 'registered-peer-update' && !instanceManager.isLeader) {
      const peerCid: string | undefined = data.peerCid as string | undefined;
      const peerUsername: string | undefined = data.peerUsername as string | undefined;
      const isOutgoing: boolean | undefined = data.isOutgoing as boolean | undefined;
      const isIncoming: boolean | undefined = data.isIncoming as boolean | undefined;
      if (peerCid !== undefined) {
        const peerCidBigInt: bigint = BigInt(peerCid);
        debugLog('P2PRegistrationService', `[P2P-SYNC] Follower received registeredPeers update: ${peerCidBigInt.toString().slice(0, 8)}... (${peerUsername ?? ''})`);
        registered(peerCidBigInt, peerUsername || '', isOutgoing, isIncoming);
        const peer: Peer = peerRecord(peerCidBigInt, peerUsername, true);
        eventEmitter.emit('p2p:peer-registered', { peer, isOutgoing, isIncoming, fromBroadcast: true });
      }
    }
  });
}

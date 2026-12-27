/** A follower tab hears of a new contact from the leader's broadcast, not from the agent's answer itself. */
import { eventEmitter } from '../event-emitter';
import { instanceManager } from '../multi-instance';
import { debugLog } from '@/lib/debug-config';
import type { BroadcastStateSyncData } from '@/types/ws-message-types';
import { peerRecord } from './peer-record';
import type { Peer } from './types';

/** What the leader broadcasts (broadcast-peer-update.ts). */
interface RegisteredPeerUpdate extends BroadcastStateSyncData {
  readonly peerUsername?: string;
  readonly isOutgoing?: boolean;
  readonly isIncoming?: boolean;
}

export type RegisteredHere = (peerCid: bigint, peerUsername: string, isOutgoing?: boolean, isIncoming?: boolean) => void;

export function followRegisteredPeers(registered: RegisteredHere): void {
  eventEmitter.on('broadcast-state-sync', (raw: unknown) => {
    const data: RegisteredPeerUpdate = raw as RegisteredPeerUpdate;
    if (data?.type !== 'registered-peer-update' || instanceManager.isLeader || data.peerCid === undefined) return;
    const { peerUsername, isOutgoing, isIncoming } = data;
    const peerCid: bigint = BigInt(data.peerCid as string);
    debugLog('P2PRegistrationService', `[P2P-SYNC] Follower received registeredPeers update: ${peerCid.toString().slice(0, 8)}... (${peerUsername ?? ''})`);
    registered(peerCid, peerUsername || '', isOutgoing, isIncoming);
    const peer: Peer = peerRecord(peerCid, peerUsername, true);
    eventEmitter.emit('p2p:peer-registered', { peer, isOutgoing, isIncoming, fromBroadcast: true });
  });
}

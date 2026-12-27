/**
 * P2P Registration Service - Main Orchestrator
 *
 * Thin class that owns shared state and delegates to module functions.
 * Preserves the singleton pattern and public API surface.
 *
 * CID LIFECYCLE: CID is PERMANENT per account. Once assigned during C2S
 * registration, it NEVER changes. Login/ClaimSession preserve the same CID.
 * P2P registrations persist by CID pairs across sessions.
 * "Peer already registered" is NOT an error - expected after reconnect.
 */

import { peerRecord } from './peer-record';
import { isPlaceholderName } from '@/lib/peer-display';
import { eventEmitter } from '../event-emitter';
import { getCurrentCid } from '../p2p/current-cid';
import { narrowWebSocketMessage } from '@/lib/ws-message-boundary';
import type { WebSocketMessage } from '@/types/ws-message-types';
import { debugLog } from '@/lib/debug-config';
import type { Peer, PeerInformation, PeerRegistrationOptions, PendingRequestEntry } from './types';
import { POLLING_INTERVAL } from './constants';
import { startPeerPoll, type PeerPoll } from './peer-poll';
import { followRegisteredPeers, type RegisteredHere } from './follower-sync';
import { followReconnect } from './reconnect-pause';
import { connectionManager } from '../connection';
import {
  listAllPeers as doListAllPeers,
  listRegisteredPeers as doListRegisteredPeers,
  updatePeerMaps,
} from './discovery';
import {
  handleWebSocketMessage as routeMessage,
  registerPeer as doRegisterPeer,
  registerUnregisteredPeers as doRegisterUnregisteredPeers,
} from './registration';
import {
  listRegisteredPeersWithRetry as doListRegisteredPeersWithRetry,
  syncPeerConnectionsFromSession as doSyncPeerConnections,
  getAutoAcceptSetting as doGetAutoAcceptSetting,
  setAutoAcceptSetting as doSetAutoAcceptSetting,
  acceptRegistrationRequest as doAcceptRegistration,
  declineRegistrationRequest as doDeclineRegistration,
} from './connection';
import { handleIncomingRegistrationWithCid as doHandleIncomingRegistration } from './incoming-registration';
import { stableLists, type PeerLists } from './peers-snapshot';
import { mayPoll } from '../sessions/moved-away';

export class P2PRegistrationService {
  private static instance: P2PRegistrationService | undefined;
  private isRunning: boolean = false;
  private registeredPeers: Map<bigint, Peer> = new Map<bigint, Peer>();
  private allPeers: Map<bigint, Peer> = new Map<bigint, Peer>();
  /** A round has answered since start(): before it, a peer missing from `registeredPeers` may still be a contact (isContact). */
  private listed: boolean = false;
  private poll: PeerPoll | null = null;
  private pendingRequests: Map<string, PendingRequestEntry> = new Map<string, PendingRequestEntry>();
  private outgoingRegistrations: Set<bigint> = new Set<bigint>();
  private incomingRegistrations: Set<bigint> = new Set<bigint>();

  private constructor() { this.setupEventListeners(); }

  public static getInstance(): P2PRegistrationService {
    return (P2PRegistrationService.instance ??= new P2PRegistrationService());
  }

  private setupEventListeners(): void {
    eventEmitter.on('websocket-message', (raw: unknown) => {
      const message: WebSocketMessage | null = narrowWebSocketMessage(raw);
      if (!message) return;
      routeMessage(message, {
        pendingRequests: this.pendingRequests,
        allPeers: this.allPeers,
        registeredPeers: this.registeredPeers,
        outgoingRegistrations: this.outgoingRegistrations,
        incomingRegistrations: this.incomingRegistrations,
        handleIncomingRegistration: (notificationCid, peerCid, peerUsername) =>
          doHandleIncomingRegistration(notificationCid, peerCid, peerUsername, this.pendingRequests, (peer: bigint): boolean | null => this.isContact(peer)),
      });
      if (this.poll) void followReconnect(this.poll, raw, getCurrentCid);
    });

    // Re-sync as soon as the socket is back, not after the 30s poll (replays start()'s options:
    // re-checking without them would drop autoRegisterAll).
    eventEmitter.on('on-ws-connection-success', async () => {
      if (!this.isRunning) return;
      await this.poll?.runNow();
    });

    followRegisteredPeers((...peer: Parameters<RegisteredHere>): void => this.setPeerRegisteredLocal(...peer));
  }

  private setPeerRegisteredLocal(peerCid: bigint, peerUsername: string, isOutgoing?: boolean, isIncoming?: boolean): void {
    const peer: Peer = this.allPeers.get(peerCid) || peerRecord(peerCid, peerUsername, true);
    peer.isRegistered = true;
    if (!isPlaceholderName(peerUsername)) {
      peer.username = peerUsername;
      peer.fullName = peerUsername;
    }
    this.registeredPeers.set(peerCid, peer);
    if (!this.allPeers.has(peerCid)) {
      this.allPeers.set(peerCid, peer);
    }
    if (isOutgoing) this.outgoingRegistrations.add(peerCid);
    if (isIncoming) this.incomingRegistrations.add(peerCid);
  }

  // ---- Public API (delegates to module functions) ----

  public async start(options: PeerRegistrationOptions = {}): Promise<void> {
    if (this.isRunning) {
      debugLog('P2PRegistrationService', 'P2P Registration Service already running');
      return;
    }
    // The session from the resolver every P2P path uses, not connectionManager's record,
    // which only a login writes: a reopened or claimed tab had none, startup threw here and
    // the page said "Messaging may be unavailable" over a working session. Marked running
    // before the await so an activation arriving meanwhile cannot start a second poll.
    this.isRunning = true;
    if (!(await getCurrentCid())) {
      this.isRunning = false;
      throw new Error('No active connection. Please connect first.');
    }
    debugLog('P2PRegistrationService', 'Starting P2P Registration Service');
    // Stopped, or stopped and started for another account: what this run hears then is about nobody here.
    const current = (): boolean => this.poll === run;
    const run: PeerPoll = startPeerPoll({
      check: () => this.checkAndRegisterPeers(options, current),
      currentCid: getCurrentCid, mayAsk: mayPoll,
      activeSessions: () => { connectionManager.invalidateSessionCache(); return connectionManager.getActiveSessionsResult(); },
      onSessionGone: (cid: bigint) => { if (current()) this.sessionGone(cid); },
      onError: (error: unknown) => {
        if (!/CID 0|No active/.test(String(error))) debugLog('P2PRegistrationService', 'Error checking and registering peers:', error);
      },
    }, POLLING_INTERVAL);
    this.poll = run;
    await run.runNow();
    // Stopped meanwhile, or the first round found the session gone from the agent.
    if (!current()) return;
    eventEmitter.emit('p2p:registration-service-started');
  }

  /**
   * The agent no longer holds this tab's session. Not 'registration-service-stopped': that means logout and
   * stops server auto-connect, which is what signs the session back in. The next activation calls start().
   */
  private sessionGone(cid: bigint): void {
    this.isRunning = false;
    this.poll = null;
    this.listed = false;
    eventEmitter.emit('p2p:session-gone-from-agent', { cid });
  }

  public stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    this.poll?.stop();
    this.poll = null;
    this.listed = false;
    debugLog('P2PRegistrationService', 'Stopped P2P Registration Service');
    eventEmitter.emit('p2p:registration-service-stopped');
  }

  /** One poll round; failures propagate to the poll (see peer-poll.ts). */
  private async checkAndRegisterPeers(options: PeerRegistrationOptions, current: () => boolean): Promise<void> {
    const allPeers: PeerInformation[] = await doListAllPeers(this.pendingRequests);
    const registeredPeers: PeerInformation[] = await doListRegisteredPeersWithRetry(this.pendingRequests);
    if (!current()) return;
    updatePeerMaps(this.allPeers, this.registeredPeers, allPeers, registeredPeers);
    this.listed = true;
    if (options.autoRegisterAll) {
      await doRegisterUnregisteredPeers(this.allPeers, this.pendingRequests);
    }
    eventEmitter.emit('p2p:peers-updated', {
      allPeers: Array.from(this.allPeers.values()),
      registeredPeers: Array.from(this.registeredPeers.values())
    });
  }

  public async listAllPeers(): Promise<PeerInformation[]> {
    return doListAllPeers(this.pendingRequests);
  }

  public async listRegisteredPeersWithRetry(maxRetries: number = 2): Promise<PeerInformation[]> {
    return doListRegisteredPeersWithRetry(this.pendingRequests, maxRetries);
  }

  public async listRegisteredPeers(): Promise<PeerInformation[]> {
    return doListRegisteredPeers(this.pendingRequests);
  }

  public async registerPeer(peerCid: bigint): Promise<void> {
    return doRegisterPeer(peerCid, this.pendingRequests);
  }

  /** A peer round now rather than at the next tick, for a lookup that missed (workspace-peers.ts). */
  public async refreshPeers(): Promise<void> { await this.poll?.runNow(); }

  /** See peers-snapshot.ts: the identity of this result is part of the contract. */
  private peersSnapshot: PeerLists | null = null;

  public getPeers(): PeerLists {
    const next: PeerLists = {
      allPeers: Array.from(this.allPeers.values()),
      registeredPeers: Array.from(this.registeredPeers.values())
    };
    this.peersSnapshot = stableLists(this.peersSnapshot, next);
    return this.peersSnapshot;
  }

  public isPeerRegistered(peerCid: bigint): boolean {
    return this.registeredPeers.has(peerCid);
  }

  /** Whether `peerCid` is a contact, or null until the agent's list has been read: a list not loaded yet is never a "no". */
  public isContact(peerCid: bigint): boolean | null {
    if (this.registeredPeers.has(peerCid)) return true;
    return this.listed ? false : null;
  }

  public hasOutgoingRegistration(peerCid: bigint): boolean {
    return this.outgoingRegistrations.has(peerCid);
  }

  public getPeerInfo(peerCid: bigint): Peer | undefined {
    return this.allPeers.get(peerCid);
  }

  public async syncPeerConnectionsFromSession(
    peerConnections: Record<string, { cid: bigint; peer_cid: bigint; peer_username: string }> | undefined
  ): Promise<void> {
    return doSyncPeerConnections(peerConnections, this.allPeers, this.registeredPeers, this.pendingRequests);
  }

  public async getAutoAcceptSetting(cidOverride?: bigint): Promise<boolean> {
    return doGetAutoAcceptSetting(cidOverride);
  }

  public async setAutoAcceptSetting(autoAccept: boolean): Promise<void> {
    return doSetAutoAcceptSetting(autoAccept);
  }

  public async acceptRegistrationRequest(peerCid: bigint, peerUsername?: string): Promise<void> {
    return doAcceptRegistration(peerCid, peerUsername, this.pendingRequests, this.registeredPeers);
  }

  public async declineRegistrationRequest(peerCid: bigint): Promise<void> {
    return doDeclineRegistration(peerCid);
  }
}

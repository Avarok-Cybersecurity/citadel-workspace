/**
 * WebSocket Service - Barrel Export
 */
export type { WebSocketServiceConfig } from './types';
export { WebSocketServiceCore } from './core';
import { WebSocketServiceCore } from './core';
import { eventEmitter } from '../event-emitter';
import { debugLog, errorLog } from '../debug-config';
import { instanceManager } from '../multi-instance/instance-manager';
import { installFollowerSessionClaims } from '../multi-instance/follower-session-claims';
import { carrySession, isGoneFromTheAgent, isOwnedByALiveConnection } from '../sessions/claim-session';
import { instanceChannel } from '../multi-instance/instance-channel';
import { KEPT_SESSION_RETRY } from '../sessions/expected-session';
import { agentLossNotice, installAgentRestartNotice } from '../reconnect/agent-restart';
import { agentRestartUnderway } from '../agent-update/restart-phase';
import { installAgentSeenRecord } from '../connection-states/agent-seen-device';
import { PAGE_WINDOW_TIMER } from '../page-timer';
import { TIMEOUT } from '../timeout-constants';
import { installClaimRelay } from '../multi-instance/claim-relay';
import { installNoticesHeardRelay } from '../multi-instance/notices-heard-relay';
import { installAgentModeRelay } from '../multi-instance/agent-mode-relay';
import { agentRefusesThisPage } from '../mobile-onboarding/agent-refusal';
import { agentMode } from '../mobile-onboarding/agent-mode';
import { keptSessionsComingBack } from '../mobile-onboarding/hand-kept-sessions-back';
import { keepsThisPagesSessions, sessionKeeper } from '../mobile-onboarding/page-session-keeper';
import type { PageSessions } from '../mobile-onboarding/page-sessions';
import { transportReadiness, type TransportReadiness } from '../mobile-onboarding/transport-readiness';
import { keptHistory, type KeptHistory } from '../agent-conversations/kept-history';
import { installKeptHistoryRelay } from '../multi-instance/kept-history-relay';
import { noticesHeard } from '../agent-conversations/capabilities';
import { installMediaFrameRelay } from '../multi-instance/media-frame-relay';
import type { InstanceInfo } from '../multi-instance/instance-manager-types';
import { installEndedSessionRelease } from '../sessions/release-ended-session';
import { installTextForgetting } from '../sessions/forget-text-on-sign-out';
import { LEADER_WIRE_EVENT } from '../websocket/leader-inbound-handler';
import { leaderOutboundHandler } from '../multi-instance/leader-outbound-handler';
import { agentRequestsOf, sendOnTheLeaderClient } from './agent-requests';
import { agentPresence } from '../mobile-onboarding/agent-presence-store';

// Singleton instance - preserves original API
export const websocketService: WebSocketServiceCore = new WebSocketServiceCore();

// What the leader sends for followers waits in the same line as its own requests; see agent-requests.ts.
leaderOutboundHandler.setWebSocketSendFunction((message: Record<string, unknown>): Promise<void> =>
  agentRequestsOf(websocketService).submit((): Promise<void> => sendOnTheLeaderClient(websocketService, message)));

// The leader's mode is the transport it has ready; followers hear it from the relay below.
transportReadiness.subscribe((): void => {
  const now: TransportReadiness = transportReadiness.get();
  if (now.kind !== 'ready') return;
  agentMode.set(now.mode);
  agentPresence.observe({ kind: 'ready', mode: now.mode });
});

// The leader carries every tab's sessions on its one connection; see follower-session-claims.ts.
installFollowerSessionClaims({
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  isLeader: (): boolean => instanceManager.isLeader,
  selfInstanceId: (): string => instanceManager.instanceId,
  instances: () => instanceManager.getAllInstances(),
  claim: carrySession,
  isOwnedByALiveConnection,
  isGoneFromTheAgent,
  reportFailure: (cid: bigint, error: unknown): void => { errorLog('FollowerSessionClaims', `claiming ${cid} for another tab failed`, error); },
  noteGone: (cid: bigint): void => { debugLog('FollowerSessionClaims', `the agent holds no session ${cid}; nothing to claim`); },
  comesBack: (): boolean => agentMode.get() === 'worker' || keptSessionsComingBack(),
  comeBackRetry: KEPT_SESSION_RETRY,
  wait: (ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
  requestReports: (): void => instanceChannel.requestCidReport(),
  unregister: (instanceId: string): void => instanceManager.unregisterInstance(instanceId),
  reportWindowMs: TIMEOUT.CID_REPORT_WINDOW_MS,
  schedule: (fn: () => void, ms: number): void => { setTimeout(fn, ms); },
});

// A tab whose session ended stops announcing it, so no leader claims it again; see release-ended-session.ts.
installEndedSessionRelease({
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  heldCid: (): bigint | null => instanceManager.cid,
  release: (): void => instanceManager.setCid(null),
});

// What an account typed and did not send goes with its sign-out; see forget-text-on-sign-out.ts.
installTextForgetting({
  onWire: (heard: (message: unknown) => void): void => { eventEmitter.on(LEADER_WIRE_EVENT, heard); },
  forget: async (cid: bigint): Promise<void> => {
    const [chats, apps] = await Promise.all([import('../chat/kept-text/kept-text-page'), import('../citadel-apps/text/page-text-drafts')]);
    await Promise.all([chats.forgetTextOf(cid), apps.forgetAppTextOf(cid)]);
  },
  failed: (error: unknown): void => { errorLog('KeptText', 'what a signed-out account typed could not be removed', error); },
});

// A claim made here is heard in every tab; see claim-relay.ts.
installClaimRelay({
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  send: (cid: bigint): void => instanceChannel.send({ type: 'session-claimed', targetInstanceId: '*', payload: { cid } }),
});

// A loss that ends within moments is said quietly; see agent-restart.ts.
installAgentRestartNotice({
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  after: PAGE_WINDOW_TIMER,
  show: agentLossNotice.set,
  updating: agentRestartUnderway,
});

// The sessions signed in here go back to an agent that restarts, and one that hangs is left; see page-session-keeper.ts.
keepsThisPagesSessions(sessionKeeper({
  readiness: transportReadiness,
  leads: (): boolean => instanceManager.isLeader,
  open: async (): Promise<PageSessions> => (await import('../websocket/on-the-installed-agent')).pageSessions(),
}));

// This device has reached an installed agent: install help is not what it needs; see agent-seen.ts.
installAgentSeenRecord({
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  mode: () => agentMode.get(),
});

// A follower's call frames go out on the leader's socket; see media-frame-relay.ts.
installMediaFrameRelay({
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  isLeader: (): boolean => instanceManager.isLeader,
  sink: () => websocketService.getClient(),
  sessionOf: (instanceId: string): bigint | null | undefined =>
    instanceManager.getAllInstances().find((tab: InstanceInfo): boolean => tab.instanceId === instanceId)?.cid,
});

// What the leader's agent says about its notifier reaches every tab; see notices-heard-relay.ts.
installNoticesHeardRelay({
  store: noticesHeard,
  isLeader: (): boolean => instanceManager.isLeader,
  send: (heard: boolean): void => instanceChannel.send({ type: 'notices-heard', targetInstanceId: '*', payload: { heard } }),
});

// How the leader runs the agent reaches every tab, so the download chip shows in each; see agent-mode-relay.ts.
installAgentModeRelay({
  store: agentMode,
  refuses: agentRefusesThisPage,
  isLeader: (): boolean => instanceManager.isLeader,
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  send: (mode: 'worker' | 'loopback', refused: boolean): void => instanceChannel.send({ type: 'agent-mode', targetInstanceId: '*', payload: { mode, refused } }),
});

// Which conversations this browser still keeps reaches every tab, each showing its own; see kept-history-relay.ts.
installKeptHistoryRelay({
  store: keptHistory,
  isLeader: (): boolean => instanceManager.isLeader,
  on: (event: string, handler: (payload: unknown) => void): void => { eventEmitter.on(event, handler); },
  send: (kept: KeptHistory): void => instanceChannel.send({ type: 'kept-history', targetInstanceId: '*', payload: kept }),
});

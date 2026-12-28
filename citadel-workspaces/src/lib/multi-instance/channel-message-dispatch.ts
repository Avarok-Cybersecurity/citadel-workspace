/**
 * Routing a channel message to its handler.
 *
 * Split out of `InstanceChannel` so the class holds the socket lifecycle and
 * this holds the switch — the two change for entirely different reasons.
 */

import { debugLog } from '@/lib/debug-config';
import type { ChannelMessage } from './channel-types';
import {
  handleOutboundRequest,
  handleOutboundAck,
  handleInboundForward,
  handleInboundAck,
  handleInstanceAnnounce,
  handleInstanceGoodbye,
  handleSessionRelease,
  handleCidUpdate,
} from './channel-messaging';
import { handleLeaderElection, handleLeaderHeartbeat , type LeaderElectionState } from './channel-leader-election';
import { recordRemoteExecution } from './executed-requests';
import { applyLeaderSocketReport, readAgentSocketState, type AgentSocketState } from './agent-socket-state';
import { instanceManager } from './instance-manager';
import { eventEmitter } from '../event-emitter';
import { claimedFromChannel, SESSION_CLAIMED, type ClaimedEvent } from './claim-relay';
import { noticesHeardFromChannel } from './notices-heard-relay';
import { agentModeFromChannel, refusedFromChannel } from './agent-mode-relay';
import { agentRefusesThisPage } from '../mobile-onboarding/agent-refusal';
import { agentMode } from '../mobile-onboarding/agent-mode';
import { keptHistoryFromChannel } from './kept-history-relay';
import { keptHistory, type KeptHistory } from '../agent-conversations/kept-history';
import { noticesHeard } from '../agent-conversations/capabilities';
import { isFromAnOlderLeadership } from './version-skew';
import { MEDIA_FRAME_OUT } from './media-frame-relay';
import { CALL_TAKEN } from '@/lib/call/call-taken-elsewhere';
import { RINGING_ELSEWHERE } from '@/lib/call/ringing-hand-off';
import { CALL_DEPARTED } from '@/lib/call/call-departure';

export function dispatchChannelMessage(
  message: ChannelMessage,
  electionState: LeaderElectionState,
  broadcastCid: () => void
): void {
  // Per frame, so ahead of the per-message log below; see media-frame-relay.ts.
  if (message.type === MEDIA_FRAME_OUT) {
    eventEmitter.emit(MEDIA_FRAME_OUT, { sender: message.senderInstanceId, payload: message.payload });
    return;
  }
  if (message.type !== 'leader-heartbeat') {
    debugLog('InstanceChannel', `[InstanceChannel] Received ${message.type} from ${message.senderInstanceId}`);
  }

  switch (message.type) {
    case 'outbound-request': handleOutboundRequest(message); break;
    case 'outbound-ack': handleOutboundAck(message); break;
    case 'inbound-forward': handleInboundForward(message); break;
    case 'inbound-ack': handleInboundAck(message); break;
    case 'leader-election': handleLeaderElection(electionState, message); break;
    case 'leader-heartbeat': handleLeaderHeartbeat(electionState, message); break;
    case 'instance-announce': handleInstanceAnnounce(electionState, message); break;
    case 'instance-goodbye': handleInstanceGoodbye(electionState, message); break;
    case 'session-release': handleSessionRelease(message); break;
    case 'cid-update': handleCidUpdate(message); break;
    case CALL_TAKEN:
    case RINGING_ELSEWHERE:
    case CALL_DEPARTED:
      eventEmitter.emit(message.type, message.payload);
      break;
    // Self-heal: leader missed our cid-update. No `instanceManager.cid` guard so
    // broadcastCid()'s tab-context fallback runs — post claim/reload owners
    // (CID not yet in instanceManager) still answer; the old guard stranded them.
    case 'cid-report-request': broadcastCid(); break;
    // Another tab's leader began executing this request id. Recorded in every
    // tab, leader or not: whoever wins the next flap needs the history, and
    // BroadcastChannel never echoes to the sender, so a tab's own completed
    // ids are never recorded here.
    case 'request-executed':
      if (message.requestId) recordRemoteExecution(message.requestId);
      break;
    case 'session-claimed': {
      const claimed: ClaimedEvent | null = claimedFromChannel(message.payload);
      if (claimed) eventEmitter.emit<ClaimedEvent>(SESSION_CLAIMED, claimed);
      break;
    }
    case 'notices-heard': {
      // The leader holds what its own socket said; a follower takes the leader's word.
      const heard: boolean | null = noticesHeardFromChannel(message.payload);
      if (heard !== null && !instanceManager.isLeader && !isFromAnOlderLeadership(message)) noticesHeard.set(heard);
      break;
    }
    case 'agent-mode': {
      const mode: 'worker' | 'loopback' | null = agentModeFromChannel(message.payload);
      if (mode !== null && !instanceManager.isLeader && !isFromAnOlderLeadership(message)) {
        agentRefusesThisPage.set(refusedFromChannel(message.payload));
        agentMode.set(mode);
      }
      break;
    }
    case 'kept-history': {
      const kept: KeptHistory | null = keptHistoryFromChannel(message.payload);
      if (kept !== null && !instanceManager.isLeader && !isFromAnOlderLeadership(message)) keptHistory.set(kept);
      break;
    }
    case 'agent-socket': {
      // The leader applies its own report; a stale one from a demoted tab is not news here.
      const state: AgentSocketState | null = readAgentSocketState(message.payload);
      if (state && !instanceManager.isLeader && !isFromAnOlderLeadership(message)) applyLeaderSocketReport(state);
      break;
    }
  }
}

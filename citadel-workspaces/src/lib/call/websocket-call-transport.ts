/**
 * The real CallTransport, over the app's existing WebSocket client.
 *
 * Everything call-specific lives behind the CallTransport interface, so this
 * file is only translation: call intent in, InternalServiceRequest out. The
 * orchestration it serves is tested against a fake of this same interface.
 */

import { websocketService } from '@/lib/websocket-service';
import { sendP2PCommand, sendPlainCommand } from '@/lib/p2p/message-send-operations';
import { CLASS_BY_CALL_SIGNAL } from '@/lib/p2p/delivery-class';
import { P2PCommandType, type CallSignalPayload, type P2PCommand } from '@/types/p2p-commands';
import type { MessageSenderConfig } from '@/lib/p2p/message-sender-types';
import type { CallTransport, OpenIntent } from './call-transport';
import { callIdentity, readBinding } from './identity/call-identity';
import { OWNED_BY_ANOTHER_WINDOW, stamped } from './identity/outgoing-stamp';
import type { WireFrame } from './frame-codec';
import { SIGNAL_QUEUE_MAX_WAIT_MS } from './call-constants';
import { isPeerOutdated } from './peer-outdated';
import { PATH_PENDING } from './open-session-retry';
import { withTurn, type TurnSource } from '@/lib/ice-servers/peer-connect-turn';
import type { PeerTurnConfig } from 'citadel-workspace-client-ts';
import { requestResponse } from '@/lib/websocket/request-response';
import { debugLog, warnLog } from '@/lib/debug-config';
import { instanceChannel, instanceManager } from '@/lib/multi-instance';
import { deliverRelayedFrame, MEDIA_FRAME_OUT, type RelayedFrame } from '@/lib/multi-instance/media-frame-relay';

/**
 * How long to wait for the service to confirm a media session.
 *
 * The service itself waits up to 5s for the peer's UDP channel before
 * answering; this must exceed that or a slow-but-successful open would be
 * reported as a failure while the session actually came up.
 */
const MEDIA_OPEN_TIMEOUT_MS: number = 10_000;

/**
 * Signals worthless when late, so they go plain (straight onto the live link, no ILM queue) and do
 * not wait in the signal chain: a keyframe request is re-sent on the next gap, a heartbeat is
 * replaced by the next one (and one delivered late says a gone peer is present), and an
 * annotation point expires in seconds. Everything else is call control that must arrive -- invite,
 * accept, decline, end, and a media-state change, sent once per change with the codec the far
 * side decodes by -- and stays reliable. Which is which is decided per kind in
 * p2p/delivery-class.ts (CLASS_BY_CALL_SIGNAL), where a new signal must be classed to compile.
 */

export interface WebSocketCallTransportOptions {
  selfCid: bigint;
  /**
   * Only the slice of the P2P sender configuration this actually uses.
   *
   * MessageSenderConfig carries eleven members built for chat — conversation
   * stores, message listeners, delivery status. Requiring all of them to send a
   * call invite would tie calling to machinery it has nothing to do with, and
   * make it untestable without standing up a conversation store.
   */
  senderConfig: Pick<MessageSenderConfig, 'getCurrentCid'>;
  /** This session's relay servers, carried on every media open (ice-servers/call-relay.ts). */
  relayFor: TurnSource;
}

export class WebSocketCallTransport implements CallTransport {
  /** Tail of the in-flight signal sends; see sendSignal for why they chain. */
  private signalChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: WebSocketCallTransportOptions) {}

  async openSession(peerCid: bigint, intent: OpenIntent): Promise<void> {
    const requestId: `${string}-${string}-${string}-${string}-${string}` = crypto.randomUUID();
    // Recorded before it is sent: only the answer to this tab's own open admits the peer's
    // frames here (use-inbound-media.ts).
    callIdentity.issued(requestId);
    debugLog('Call', 'requesting media session', { peerCid: peerCid.toString() });
    const turn: PeerTurnConfig | null = await this.relay();

    // Awaiting the service's verdict is the point: MediaOpen can fail there —
    // no UDP channel, peer gone — and a resolve-on-queue would report success
    // while the manager fans frames into a session that never existed. That
    // failure path is the one that tells the user WHY the call cannot start.
    try {
      await requestResponse<true>({
        request: {
          MediaOpen: withTurn({
            request_id: requestId,
            cid: this.options.selfCid,
            peer_cid: peerCid,
            take_over: intent.takeOver,
            ...(intent.callId === null ? {} : { call_id: intent.callId }),
          }, turn),
        },
        requestId,
        // sendRequest, not the raw client: in a follower tab there is no client,
        // and this proxies through the leader with the answer routed back here
        // by this request_id (send-request.ts).
        sendRequest: (request) => websocketService.sendRequest(request as Record<string, unknown>),
        timeoutMs: MEDIA_OPEN_TIMEOUT_MS,
        operationName: 'MediaOpen',
        matcher: {
          matchSuccess: (message) => {
            const opened: { request_id?: string; binding?: unknown } | undefined = message.MediaSessionOpened as { request_id?: string; binding?: unknown } | undefined;
            if (opened?.request_id !== requestId) return undefined;
            callIdentity.bound(peerCid, readBinding(opened.binding));
            return true;
          },
          matchFailure: (message) => {
            const failed: { request_id?: string; message?: string; refusal?: string; } | undefined = message.MediaSessionFailed as
              | { request_id?: string; message?: string; refusal?: string }
              | undefined;
            if (failed?.request_id !== requestId) return undefined;
            // By its name, as a pending path is: the lifecycle keeps the call and offers to move it here.
            if (failed.refusal === OWNED_BY_ANOTHER_WINDOW) {
              callIdentity.count('owned_by_another_window');
              return OWNED_BY_ANOTHER_WINDOW;
            }
            if (isPeerOutdated(failed.refusal) || failed.refusal === PATH_PENDING) return failed.refusal;
            return failed.message ?? 'the media session could not be opened';
          },
        },
      });
    } catch (error) {
      // The service's own sentence, as a top-level string so a console capture
      // prints it whole. In a group the manager turns a refused leg into that
      // peer dropping out, and the reason went nowhere: a CI run saw one mesh
      // leg never open, four times, with nothing saying why.
      //
      // Not PathPending: that one is asked again every few seconds while the two look for a
      // path, and it is the lifecycle's to report once it gives up (media-session-lifecycle.ts).
      const reason: string = error instanceof Error ? error.message : String(error);
      if (reason === PATH_PENDING || reason === OWNED_BY_ANOTHER_WINDOW) debugLog('Call', `media session with ${peerCid} waits for a path`);
      else warnLog('Call', `media session with ${peerCid} was refused:`, reason);
      throw error;
    }

    debugLog('Call', 'media session opened', { peerCid: peerCid.toString() });
  }

  /** The relay servers for an open; none when they cannot be had, which a direct path does not need. */
  private async relay(): Promise<PeerTurnConfig | null> {
    try {
      return await this.options.relayFor(this.options.selfCid);
    } catch (error) {
      warnLog('Call', 'opening without relay servers:', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  async closeSession(peerCid: bigint): Promise<void> {
    await websocketService.sendRequest({
      MediaClose: {
        request_id: crypto.randomUUID(),
        cid: this.options.selfCid,
        peer_cid: peerCid,
      },
    });
  }

  sendFrame(peerCid: bigint, frame: WireFrame, repeat: boolean): void {
    // Deliberately not awaited, and deliberately not routed through the generic
    // request path: at 30-60 frames a second per track, a promise and a full
    // request serialization per frame is pure overhead for a result nobody
    // inspects.
    if (!instanceManager.isLeader) {
      // The media stays in this tab; only the encoded frame crosses, once, and
      // the leader puts it on its socket. See media-frame-relay.ts.
      const relayed: RelayedFrame = { cid: this.options.selfCid, peerCid, ...frame, repeat };
      instanceChannel.send({ type: MEDIA_FRAME_OUT, targetInstanceId: 'leader', payload: relayed });
      return;
    }
    // getClient(), not getWasmClient(): the async variant awaits init(), and a
    // frame path cannot afford an await per frame. By the time frames flow the
    // client is initialised, so the synchronous accessor is the correct one.
    // The leader's own call sends here and never relays.
    // This tab's own call, on this tab's own session: there is no other sender to vouch for.
    deliverRelayedFrame({ cid: this.options.selfCid, peerCid, ...frame, repeat }, true, websocketService.getClient(), (): boolean => true);
  }

  async sendSignal(peerCid: bigint, signal: CallSignalPayload): Promise<void> {
    // The cast is the narrowing above meeting a wider published signature: both
    // senders take the full config but read only getCurrentCid, and even that is
    // skipped when the sender cid is supplied -- as it is here.
    const config: MessageSenderConfig = this.options.senderConfig as MessageSenderConfig;
    const command: P2PCommand = { type: P2PCommandType.CallSignal, payload: stamped(peerCid, signal) };
    if (CLASS_BY_CALL_SIGNAL[signal.kind] === 'plain') {
      await sendPlainCommand(config, peerCid, command, this.options.selfCid);
      return;
    }
    // Call control goes on the RELIABLE path while the media it sets up goes on
    // the lossy one. Losing a video frame costs a sixtieth of a second; losing
    // a "call ended" leaves both sides staring at a call that is over.
    //
    // Chained, not raced. A group call fans one signal out to every invitee in
    // the same tick (Promise.all in the manager), and two sends interleaving
    // through the messenger's async path reproducibly lose exactly one of
    // them: the caller logs both sends, one peer never rings. Serialising the
    // wire I/O here keeps every caller's concurrent shape while the messages
    // actually leave one at a time — they are a few hundred bytes each.
    const send: Promise<void> = this.signalChain.then(() => sendP2PCommand(config, peerCid, command, this.options.selfCid));
    // The chain absorbs failures so one refused signal cannot poison every
    // signal after it; the caller still sees its own rejection.
    //
    // It also stops waiting after SIGNAL_QUEUE_MAX_WAIT_MS. Nothing along the
    // path below has a timeout, so without this one stalled send would hold the
    // queue — and the hang-up behind it — indefinitely, which is the exact
    // outcome the ordering exists to prevent.
    this.signalChain = Promise.race([
      send.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => setTimeout(resolve, SIGNAL_QUEUE_MAX_WAIT_MS)),
    ]);
    return send;
  }
}

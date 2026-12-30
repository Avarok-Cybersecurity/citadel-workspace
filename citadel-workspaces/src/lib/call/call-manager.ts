/**
 * Call orchestration: signalling in, state out, media sessions opened and closed
 * at the right moments.
 *
 * All I/O is injected (see CallTransport), so the ordering rules here can be
 * tested directly. The ordering is the whole difficulty — a media session opened
 * before the peer accepted wastes a UDP channel on a call that may never happen,
 * and one opened after frames start arriving drops the beginning of the call.
 *
 * Inbound signal handling and session open/close live in their own modules
 * (call-signal-handling, media-session-lifecycle) behind CallManagerInternals.
 */

import { stillInCall } from './participant-presence';
import { sendAnnotationThrottled } from './annotation-signal';
import { newStrokeClock, type StrokeClock } from './annotation-rate';
import type {
  CallDeclineReason,
  CallEndReason,
  CallMediaKinds,
  CallSignalPayload,
} from '@/types/p2p-commands';
import { callRoomId, canAddParticipant, type CallEvent, type CallHome, type CallState } from './call-state';
import { reduce } from './call-reducer';
import type { WireFrame } from './frame-codec';
import { PeerCodecBook } from './peer-codec-book';
import { MEDIA_WIRE_VERSION } from './call-constants';
import { CallDeadline } from './call-deadline';
import { LinkRemedy } from './link-remedy';
import type { CallManagerInternals, CallManagerOptions } from './call-manager-internals';

// What a caller must supply; what the collaborators may see lives beside it.
export type { CallManagerOptions } from './call-manager-internals';
import { CallLivenessBinding } from './call-liveness-binding';
import { announceSelfMedia, announceSendCodec, handleInboundSignal } from './call-signal-handling';
import { closeAllSessions, openSessionFor, reopenAllSessions } from './media-session-lifecycle';
import type { CallStatus, CallParticipant } from '@/lib/call/call-state';

export { MEDIA_WIRE_VERSION, RING_TIMEOUT_MS } from './call-constants';

export class CallManager {
  private state: CallState | null = null;
  /** Peers we have an open media session with, so close is exact. */
  private readonly openSessions: Set<bigint> = new Set<bigint>();
  /** Last point admitted per stroke; see annotation-rate.ts. */
  private readonly annotationClock: StrokeClock = newStrokeClock();
  private readonly openingSessions: Map<bigint, Promise<void>> = new Map();
  private readonly sendReopens: Map<bigint, number> = new Map<bigint, number>();
  /** Codec facts peers told us; consumed by the provider's codec sync. */
  readonly codecs: PeerCodecBook = new PeerCodecBook();
  private readonly deadline: CallDeadline;
  private readonly links: LinkRemedy = new LinkRemedy();

  /** Watches for peers going silent; see call-liveness-binding. */
  private readonly liveness: CallLivenessBinding;

  constructor(private readonly options: CallManagerOptions) {
    this.liveness = new CallLivenessBinding(options, () => this.internals());
    this.deadline = new CallDeadline({
      schedule: options.schedule,
      getStatus: (): CallStatus | null => this.state?.status ?? null,
      onExpired: (status): undefined => {
        if (status !== 'connecting') return void this.end('unanswered');
        this.apply({ type: 'failed', reason: 'The call could not connect.' });
        void closeAllSessions(this.internals());
      },
    });
  }

  getState(): CallState | null { return this.state; }

  private apply(event: CallEvent): void {
    const next: CallState | null = reduce(this.state, event);
    if (next === this.state) return;
    this.state = next;
    if (next?.status === 'ended' || next?.status === 'failed') this.links.clear();
    this.deadline.observeState(next);
    this.liveness.observeState(next);
    this.options.onStateChanged(next);
  }

  /** The face the extracted signal/session modules operate on. */
  private internals(): CallManagerInternals {
    const o: CallManagerOptions = this.options;
    return {
      transport: o.transport, selfCid: o.selfCid, capabilities: o.capabilities, health: o.health,
      codecs: this.codecs, openSessions: this.openSessions, openingSessions: this.openingSessions, sendReopens: this.sendReopens,
      now: o.now, schedule: o.schedule, getState: () => this.state,
      apply: (event) => this.apply(event),
      keyframeRequested: (track) => o.onKeyframeRequested(track),
      observedLink: (cid) => o.observedLink?.(cid),
      linkReported: (cid, link) => o.onLinkReported?.(this.links.report(cid, link), cid),
      peerSeen: (cid) => this.liveness.peerSeen(cid), lastSignOfLife: () => this.liveness.signOfLife(),
      resolvePeerName: (cid) => o.resolvePeerName(cid), declinedWhileBusy: (declined) => o.onDeclinedWhileBusy(declined), incompatibleInvite: (invite) => o.onIncompatibleInvite(invite),
    };
  }

  /** Place a call. Signals every invitee, but opens no media session yet. */
  async start(
    callId: string,
    invitees: Array<{ cid: bigint; username: string }>,
    media: CallMediaKinds,
    home: CallHome,
    videoSendCodec: string | null,
  ): Promise<void> {
    this.codecs.clear();
    // apply() arms the ringing-out deadline; see call-deadline.
    this.apply({ type: 'invite-sent', callId, home, media, invitees });
    const roomId: string | null = callRoomId(home);

    const invite: CallSignalPayload = {
      kind: 'CallInvite',
      call_id: callId,
      media,
      codecs: this.options.capabilities,
      media_wire_version: MEDIA_WIRE_VERSION,
      video_send_codec: videoSendCodec,
      ...(roomId
        ? { group: { room_id: roomId, members: invitees.map((i) => i.cid.toString()) } }
        : {}),
    };

    // In parallel: an unreachable peer must not delay ringing everyone else.
    await Promise.all(
      invitees.map((invitee) =>
        this.options.transport.sendSignal(invitee.cid, invite).catch(() => {
          // That peer failing to be invited, not the call failing: they never ring.
          this.apply({ type: 'peer-declined', cid: invitee.cid, reason: 'unsupported' });
        }),
      ),
    );
  }

  /** Handle inbound call control from a peer. */
  async handleSignal(from: bigint, username: string, signal: CallSignalPayload, to?: bigint): Promise<void> { return handleInboundSignal(this.internals(), from, username, signal, to); }

  /** Another tab took over the browser's connection; see reopenAllSessions. */
  async reopenMedia(takeOver: boolean): Promise<void> { return reopenAllSessions(this.internals(), takeOver); }
  /** The agent answered MediaSessionFailed about `peer`; see send-refusal.ts for which ones count. */
  async mediaRefused(peer: bigint, message: string): Promise<void> { return (await import('./send-refusal')).onSendRefused(this.internals(), peer, message); }

  /** Answer the ringing call. */
  async accept(media: CallMediaKinds, videoSendCodec: string | null): Promise<void> {
    const state: CallState | null = this.state;
    if (!state || state.status !== 'ringing-in') return;

    this.apply({ type: 'accepted-locally', media });

    // Everyone still expected in the call hears the accept — in a group that
    // includes co-invitees who have not answered yet, which is how two
    // invitees find each other without the caller relaying anything.
    const peers: CallParticipant[] = [...state.participants.values()].filter(stillInCall);
    //
    // Per-peer catch, like every other fan-out in this file. Without it
    // Promise.all rejects on the first unreachable co-invitee and never reaches
    // openSessionFor below, so NO session opens with anyone — including the
    // caller — while we have already moved to `connecting`. Group rosters come
    // from room membership rather than connected peers, so that is the normal
    // case there; in 1:1 this list is just the caller. Hence group-only.
    await Promise.all(
      peers.map((p) =>
        this.options.transport
          .sendSignal(p.cid, {
            kind: 'CallAccept',
            call_id: state.callId,
            codecs: this.options.capabilities,
            media,
            video_send_codec: videoSendCodec,
          })
          .catch(() => undefined),
      ),
    );
    // Opened after the accept is on the wire, so the peer is already expecting
    // frames by the time the session exists — and only where BOTH sides have
    // answered: the caller (in the call by dialling, seeded 'connecting') and
    // any co-invitee whose accept already arrived. The rest get their session
    // when their CallAccept lands.
    const ready: CallParticipant[] = peers.filter((p): boolean => p.status === 'connecting' || p.status === 'active');
    await Promise.all(ready.map((p) => openSessionFor(this.internals(), p.cid, null)));
  }

  async decline(reason: CallDeclineReason): Promise<void> {
    const state: CallState | null = this.state;
    if (!state) return;

    const peers: bigint[] = [...state.participants.keys()];
    this.apply({ type: 'declined-locally', reason }); // before the send: see end()
    const decline: CallSignalPayload = { kind: 'CallDecline', call_id: state.callId, reason };
    await Promise.all(
      peers.map((cid) => this.options.transport.sendSignal(cid, decline).catch(() => undefined)),
    );
  }

  /** Leave or cancel the call, telling everyone and releasing every session. */
  async end(reason: CallEndReason): Promise<void> {
    const state: CallState | null = this.state;
    if (!state) return;

    const peers: bigint[] = [...state.participants.keys()];
    const bye: CallSignalPayload = { kind: 'CallEnd', call_id: state.callId, reason };
    // Settle local state FIRST, as decline() does: sendSignal is unbounded, so
    // awaiting it left the camera lit while Leave did nothing, and the ring
    // deadline's end('unanswered') never applied. The rest is best-effort.
    this.apply({ type: 'ended', reason });
    void closeAllSessions(this.internals());
    void Promise.all(
      peers.map((cid) => this.options.transport.sendSignal(cid, bye).catch(() => undefined)),
    );
  }

  /** Tell peers the microphone or camera changed; see call-signal-handling. */
  async setSelfMedia(media: CallMediaKinds): Promise<void> { return announceSelfMedia(this.internals(), media); }

  /** One drawn point to everyone, rate-limited; see lib/call/annotation-signal. */
  annotate(author: string, id: string, point: { x: number; y: number }): void {
    if (!this.state) return;
    sendAnnotationThrottled(this.options.transport, this.state, this.annotationClock, this.options.now(), author, id, point);
  }

  /** Tell peers our send codec changed; the why lives with the implementation
   *  in call-signal-handling. */
  async announceSendCodec(codec: string | null): Promise<void> { return announceSendCodec(this.internals(), codec); }

  /** Fan one encoded frame out to every participant who is in the call. */
  sendFrame(frame: WireFrame): void {
    const state: CallState | null = this.state;
    if (!state) return;

    for (const participant of state.participants.values()) {
      if (participant.status !== 'active' && participant.status !== 'connecting') continue;
      if (!this.openSessions.has(participant.cid)) continue;
      this.options.transport.sendFrame(participant.cid, frame, this.links.repeatsTo(participant.cid));
    }
  }

  async requestKeyframe(from: bigint, track: number): Promise<void> {
    const state: CallState | null = this.state;
    if (!state) return;
    await this.options.transport
      .sendSignal(from, { kind: 'CallKeyframeRequest', call_id: state.callId, track })
      .catch(() => undefined);
  }

  markConnected(cid: bigint): void { this.apply({ type: 'peer-connected', cid }); }

  /** Self is not a participant: CallStage synthesises that tile. */
  markSelfSpeaking(s: boolean): void { this.apply({ type: 'self-speaking-changed', speaking: s }); }
  canAdd(withVideo: boolean): boolean { return this.state ? canAddParticipant(this.state, withVideo) : true; }
}

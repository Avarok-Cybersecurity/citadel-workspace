/**
 * A call's health: the counters (call-media-stats), what this browser does with the sound, and
 * which tab carries the call, read together once a second by the readout and once a heartbeat by
 * each peer.
 *
 * The browser's own state comes in through `CallHealthDeps`, so this holds no element, no
 * AudioContext and no channel itself (SBIO); the hints and the diagnostics text are pure too.
 */
import { CallMediaStats, type HealthSnapshot, type PlaybackState } from './call-media-stats';
import { CALL_SILENCE_RULE } from './silent-audio';
import { deliveryRate, type DeliveryCount, type TrackFrames } from './mic-processing';
import type { CallHealthPort } from './call-manager-internals';
import type { CallTransport, OpenIntent } from './call-transport';
import type { CaptureFailure } from './media-capture';

/** Which tab puts this call's frames on the agent's socket. */
export interface MediaCarrier {
  /** True when this tab holds the socket; false when it relays through the leader tab. */
  leader: boolean;
  /** This tab's session, whose frames these are. */
  session: bigint | null;
}

export interface CallHealthDeps {
  now: () => number;
  playbackOf: (peer: bigint) => PlaybackState;
  resumePlayback: () => Promise<void>;
  restartAudio: () => void;
  carrier: () => MediaCarrier;
  videoCodec: () => string | null;
  /** 'track-transforms' or 'worklet': which route the microphone and the speaker take. */
  audioRoute: () => 'track-transforms' | 'worklet';
  /** Take sound from another input device mid-call (lib/call/microphone-switch); '' is the default. */
  switchMicrophone: (deviceId: string) => Promise<CaptureFailure | null>;
  /** The microphone's track as the browser describes it, or null with no microphone. */
  microphone: () => MicTrackState | null;
}

/**
 * What the browser says about the microphone's track. Packets of digital silence flow at full rate
 * from a track this app disabled, a track the browser or system muted, and a stereo device whose
 * channels cancel in the browser's processing; these fields tell the three apart.
 */
export interface MicTrackState {
  /** Opaque; used to mark the device in use, never copied into the diagnostics. */
  deviceId: string | null;
  enabled: boolean;
  muted: boolean;
  readyState: MediaStreamTrackState;
  channelCount: number | null;
  /** A boolean, or the mode a newer browser names instead (for one, "remote-only"). */
  echoCancellation: boolean | string | null;
  /**
   * The rest of the processing the browser applies before this app sees a sample. Which engine
   * does it differs by system for one browser version, so these and the platform are what tell a
   * capture the system's own voice processing silenced from one the browser's did.
   */
  autoGainControl: boolean | null;
  noiseSuppression: boolean | null;
  /** Null where the browser does not report it, which is most of them. */
  voiceIsolation: boolean | null;
  /**
   * The browser's own count of the frames the device produced and the frames it delivered to
   * this track (MediaStreamTrack.stats); null where the browser has no such count.
   */
  frames: TrackFrames | null;
}

export interface CallHealthReading {
  at: number;
  snapshot: HealthSnapshot;
  /** How this browser plays each peer's sound. */
  playback: Map<bigint, PlaybackState>;
  carrier: MediaCarrier;
  videoCodec: string | null;
  audioRoute: 'track-transforms' | 'worklet';
  microphone: MicTrackState | null;
  /** Frames a second the browser delivered to the microphone's track since the previous reading; null without two counts. */
  micDelivery: number | null;
}

export class CallHealth {
  readonly stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);

  private lastDelivered: DeliveryCount | null = null;

  constructor(private readonly deps: CallHealthDeps) {}

  /** The manager's end: our counts out on each heartbeat, theirs in. */
  port(): CallHealthPort {
    return {
      reportFor: (cid: bigint) => this.stats.reportFor(cid, this.deps.playbackOf(cid)),
      lastFrameAt: (cid: bigint): number | null => this.stats.lastFrameAt(cid),
      reported: (cid, report): void => this.stats.peerReported(cid, report, this.deps.now()),
      sessionOpened: (cid: bigint): void => this.stats.sessionOpened(cid, this.deps.now()),
      sendRefused: (cid: bigint, message: string): void => this.stats.sendRefused(cid, message),
    };
  }

  /** `transport`, counting every frame it is handed for each peer. */
  counting(transport: CallTransport): CallTransport {
    return {
      openSession: (peer: bigint, intent: OpenIntent) => transport.openSession(peer, intent),
      closeSession: (peer: bigint) => transport.closeSession(peer),
      sendSignal: (peer, signal) => transport.sendSignal(peer, signal),
      sendFrame: (peer, frame, repeat): void => {
        this.stats.frameSent(peer, frame.kind);
        transport.sendFrame(peer, frame, repeat);
      },
    };
  }

  /** One reading; rates are since the previous one, so one reader calls this. */
  read(): CallHealthReading {
    const at: number = this.deps.now();
    const snapshot: HealthSnapshot = this.stats.snapshot(at);
    const microphone: MicTrackState | null = this.deps.microphone();
    const delivered: DeliveryCount | null = microphone?.frames ? { at, deviceId: microphone.deviceId, delivered: microphone.frames.delivered } : null;
    const micDelivery: number | null = deliveryRate(this.lastDelivered, delivered);
    this.lastDelivered = delivered;
    return {
      at,
      snapshot,
      playback: new Map(snapshot.peers.map((p) => [p.peer, this.deps.playbackOf(p.peer)])),
      carrier: this.deps.carrier(),
      videoCodec: this.deps.videoCodec(),
      audioRoute: this.deps.audioRoute(),
      microphone,
      micDelivery,
    };
  }

  /** For a microphone that delivers silence: another input device, without leaving the call. */
  chooseMicrophone(deviceId: string): Promise<CaptureFailure | null> { return this.deps.switchMicrophone(deviceId); }

  microphoneId(): string | null { return this.deps.microphone()?.deviceId ?? null; }

  /** Everything this end can do for its sound: play what arrives, and a fresh encoder for what leaves. */
  async fixAudio(): Promise<void> {
    this.deps.restartAudio();
    await this.deps.resumePlayback();
  }
}

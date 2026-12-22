/**
 * A call's health: the counters (call-media-stats), what this browser does with the sound, and
 * which tab carries the call, read together once a second by the readout and once a heartbeat by
 * each peer.
 *
 * The browser's own state comes in through `CallHealthDeps`, so this holds no element, no
 * AudioContext and no channel itself (SBIO); the hints and the diagnostics text are pure too.
 */
import { CallMediaStats, type HealthSnapshot, type PlaybackState } from './call-media-stats';
import type { CallHealthPort } from './call-manager-internals';
import type { CallTransport } from './call-transport';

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
}

export interface CallHealthReading {
  at: number;
  snapshot: HealthSnapshot;
  /** How this browser plays each peer's sound. */
  playback: Map<bigint, PlaybackState>;
  carrier: MediaCarrier;
  videoCodec: string | null;
  audioRoute: 'track-transforms' | 'worklet';
}

export class CallHealth {
  readonly stats: CallMediaStats = new CallMediaStats();

  constructor(private readonly deps: CallHealthDeps) {}

  /** The manager's end: our counts out on each heartbeat, theirs in. */
  port(): CallHealthPort {
    return {
      reportFor: (cid: bigint) => this.stats.reportFor(cid, this.deps.playbackOf(cid)),
      reported: (cid, report): void => this.stats.peerReported(cid, report, this.deps.now()),
      sessionOpened: (cid: bigint): void => this.stats.sessionOpened(cid, this.deps.now()),
      sendRefused: (cid: bigint, message: string): void => this.stats.sendRefused(cid, message),
    };
  }

  /** `transport`, counting every frame it is handed for each peer. */
  counting(transport: CallTransport): CallTransport {
    return {
      openSession: (peer: bigint) => transport.openSession(peer),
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
    return {
      at,
      snapshot,
      playback: new Map(snapshot.peers.map((p) => [p.peer, this.deps.playbackOf(p.peer)])),
      carrier: this.deps.carrier(),
      videoCodec: this.deps.videoCodec(),
      audioRoute: this.deps.audioRoute(),
    };
  }

  /** Everything this end can do for its sound: play what arrives, and a fresh encoder for what leaves. */
  async fixAudio(): Promise<void> {
    this.deps.restartAudio();
    await this.deps.resumePlayback();
  }
}

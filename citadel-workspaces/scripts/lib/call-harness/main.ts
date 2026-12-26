/**
 * A whole call's media path on one page, without a network: the app's own `CallSession` captures
 * and encodes a source of known content, and a second one decodes and plays it.
 *
 * Query: `seconds`; `transforms=off` takes away the two Chromium-only track transforms, so
 * Chromium takes the route of Safari and Firefox; `codec` limits what the receiver can decode;
 * `channels` and `rate` shape the microphone (default one channel at 48 kHz).
 */
import { CallMediaStats } from '@/lib/call/call-media-stats';
import { CALL_SILENCE_RULE } from '@/lib/call/silent-audio';
import { CallSession } from '@/lib/call/call-session';
import { probeMediaCapabilities, supportedVideoDecoders, type MediaCapabilityReport } from '@/lib/call/codec-support';
import type { WireFrame } from '@/lib/call/frame-codec';
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';
import { receive, type Received } from './receiver';
import { knownSource, type KnownSource, type MicShape } from './source';

const PEER: bigint = 1n;
type Decoders = Awaited<ReturnType<typeof supportedVideoDecoders>>;

export interface CallMediaResult {
  probe: MediaCapabilityReport;
  codec: string | null;
  seconds: number;
  sent: { audio: number; video: number };
  received: { frames: number; audioPeak: number; flashes: number; beeps: number };
  /** Median milliseconds from shown or sounded at the source to seen or heard, or null. */
  delay: { video: number | null; audio: number | null };
}

function medianDelay(from: number[], to: number[]): number | null {
  const delays: number[] = to
    .map((at) => at - (from.filter((start) => start <= at).at(-1) ?? -Infinity))
    .filter((delay) => delay < 950)
    .sort((a, b) => a - b);
  return delays.length === 0 ? null : Math.round(delays[delays.length >> 1]);
}

async function run(): Promise<CallMediaResult> {
  const query: URLSearchParams = new URLSearchParams(location.search);
  const seconds: number = Number(query.get('seconds'));
  if (query.get('transforms') === 'off') {
    Reflect.deleteProperty(globalThis, 'MediaStreamTrackProcessor');
    Reflect.deleteProperty(globalThis, 'MediaStreamTrackGenerator');
  }
  const probe: MediaCapabilityReport = await probeMediaCapabilities();
  const context: AudioContext = new AudioContext({ sampleRate: 48_000 });
  await context.resume();
  const mic: MicShape = { channels: Number(query.get('channels') ?? 1), sampleRate: Number(query.get('rate') ?? 48_000) };
  const source: KnownSource = knownSource(seconds, mic);
  navigator.mediaDevices.getUserMedia = (): Promise<MediaStream> => Promise.resolve(source.stream);

  const sent: CallMediaResult['sent'] = { audio: 0, video: 0 };
  const sessions: { caller?: CallSession; callee?: CallSession } = {};
  const session = (onFrame: (frame: WireFrame) => void, other: 'caller' | 'callee'): CallSession => new CallSession({
    onFrame,
    onStreamsChanged: () => {},
    onSpeakingChanged: () => {},
    onTrackEnded: () => {},
    onNeedKeyframe: () => sessions[other]?.requestKeyframe(),
    onCaptureFailed: (failure) => { throw new Error(`capture failed: ${failure.message}`); },
    onVideoPausedForLink: () => {},
    stats: new CallMediaStats(CALL_SILENCE_RULE),
  });
  const callee: CallSession = session(() => {}, 'caller');
  const caller: CallSession = session((frame) => {
    if (frame.kind === CALL_KIND_AUDIO) sent.audio += 1;
    else sent.video += 1;
    const copy: WireFrame = { ...frame, payload: frame.payload.slice() };
    setTimeout((): void => callee.acceptFrame(PEER, copy), 0);
  }, 'callee');
  Object.assign(sessions, { caller, callee });

  await caller.start({ audio: true, video: true, screen: false });
  const only: string | null = query.get('codec');
  const decoders: Decoders = await supportedVideoDecoders();
  caller.renegotiateSendCodec([only === null ? decoders : decoders.filter((d) => d.codec.startsWith(only))]);
  const codec: string | null = caller.getCodec();
  if (codec !== null) callee.setPeerReceiveCodec(PEER, codec);

  const got: Received = receive(context, () => callee.getRemoteStreams().get(PEER), () => callee.getRemoteAudioStreams().get(PEER));
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  caller.close();
  callee.close();
  return {
    probe, codec, seconds, sent,
    received: { frames: got.frames, audioPeak: got.audioPeak, flashes: got.flashes.length, beeps: got.beeps.length },
    delay: { video: medianDelay(source.flashes, got.flashes), audio: medianDelay(source.beeps, got.beeps) },
  };
}

declare global {
  interface Window { callMedia?: { result: CallMediaResult } | { error: string } }
}

// A call always begins with a press, and browsers start sound only after one.
document.getElementById('start')?.addEventListener('click', () => {
  run().then(
    (result) => { window.callMedia = { result }; },
    (error: unknown) => { window.callMedia = { error: error instanceof Error ? (error.stack ?? error.message) : String(error) }; },
  );
});

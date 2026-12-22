/**
 * The browser's side of a call's health (lib/call/call-health.ts): this tab's sound elements and
 * audio graph, whether it holds the agent socket, and which route the microphone takes.
 */
import { CallHealth, type MicTrackState } from '@/lib/call/call-health';
import { framesOf, processingOf } from '@/lib/call/mic-processing';
import type { CaptureFailure } from '@/lib/call/media-capture';
import type { CallSession } from '@/lib/call/call-session';
import { trackProcessor } from '@/lib/call/track-transforms';
import { instanceManager } from '@/lib/multi-instance';
import { playbackOf, resumePlayback } from './call-playback';

export function createCallHealth(session: () => CallSession | null, selfCid: bigint): CallHealth {
  return new CallHealth({
    now: (): number => Date.now(),
    playbackOf,
    resumePlayback,
    restartAudio: (): void => session()?.restartAudio(),
    carrier: () => ({ leader: instanceManager.isLeader, session: selfCid }),
    videoCodec: () => session()?.getCodec() ?? null,
    audioRoute: () => (trackProcessor() === null ? 'worklet' : 'track-transforms'),
    switchMicrophone: async (deviceId: string): Promise<CaptureFailure | null> => {
      const current: CallSession | null = session();
      return current === null ? null : current.switchMicrophone(deviceId);
    },
    microphone: (): MicTrackState | null => {
      const track: MediaStreamTrack | null = session()?.microphoneTrack() ?? null;
      if (track === null) return null;
      const settings: MediaTrackSettings = track.getSettings();
      return { deviceId: settings.deviceId ?? null, enabled: track.enabled, muted: track.muted, readyState: track.readyState,
        channelCount: settings.channelCount ?? null, ...processingOf(settings as Record<string, unknown>), frames: framesOf((track as { stats?: unknown }).stats) };
    },
  });
}

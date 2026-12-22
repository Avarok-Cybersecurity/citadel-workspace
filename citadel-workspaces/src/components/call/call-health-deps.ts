/**
 * The browser's side of a call's health (lib/call/call-health.ts): this tab's sound elements and
 * audio graph, whether it holds the agent socket, and which route the microphone takes.
 */
import { CallHealth } from '@/lib/call/call-health';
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
    switchMicrophone: async (deviceId: string) => {
      const current: CallSession | null = session();
      return current === null ? null : current.switchMicrophone(deviceId);
    },
    microphoneId: () => session()?.microphoneId() ?? null,
  });
}

/**
 * The one audio graph a call's worklets run in: made by the first user of it, closed by the last.
 *
 * Shared because phones allow few audio contexts, and closed because an idle running one keeps the
 * phone's audio hardware awake.
 */
import workletUrl from './call-audio.worklet.ts?worker&url';
import { AUDIO_SAMPLE_RATE } from '../codec-support';
import { debugLog } from '@/lib/debug-config';

interface Shared {
  context: AudioContext;
  /** The worklets are loaded; a node may be made. */
  ready: Promise<void>;
  users: number;
  dispose: () => void;
}

let shared: Shared | null = null;

const GESTURES: readonly ['pointerdown', 'keydown'] = ['pointerdown', 'keydown'] as const;

/**
 * Keep `context` running. A browser may start it suspended until the person touches the page, and
 * a phone suspends it for an incoming phone call; each of these is a moment it may be resumed.
 */
function keepRunning(context: AudioContext): () => void {
  const resume = (): void => {
    if (context.state === 'running' || context.state === 'closed') return;
    context.resume().catch((error: unknown): void => debugLog('Call', 'audio context stays suspended', error));
  };
  for (const gesture of GESTURES) document.addEventListener(gesture, resume, true);
  document.addEventListener('visibilitychange', resume);
  context.addEventListener('statechange', resume);
  resume();
  return (): void => {
    for (const gesture of GESTURES) document.removeEventListener(gesture, resume, true);
    document.removeEventListener('visibilitychange', resume);
    context.removeEventListener('statechange', resume);
  };
}

function open(): Shared {
  const context: AudioContext = new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE, latencyHint: 'interactive' });
  const stopResuming: () => void = keepRunning(context);
  return {
    context,
    ready: context.audioWorklet.addModule(workletUrl),
    users: 0,
    dispose: (): void => {
      stopResuming();
      context.close().catch((error: unknown): void => debugLog('Call', 'audio context did not close', error));
    },
  };
}

export interface CallAudioLease {
  readonly context: AudioContext;
  readonly ready: Promise<void>;
  release: () => void;
}

/** Use the call's audio graph until `release`. */
export function acquireCallAudio(): CallAudioLease {
  const mine: Shared = (shared ??= open());
  mine.users += 1;
  let released: boolean = false;
  return {
    context: mine.context,
    ready: mine.ready,
    release: (): void => {
      if (released) return;
      released = true;
      mine.users -= 1;
      if (mine.users > 0) return;
      shared = null;
      mine.dispose();
    },
  };
}

/** The call's audio graph's state, or null when no worklet route is in use (track transforms). */
export function callAudioState(): AudioContextState | null {
  return shared?.context.state ?? null;
}

/** Ask the call's audio graph to run; part of "Fix audio", which a press makes a gesture. */
export async function resumeCallAudio(): Promise<void> {
  if (shared && shared.context.state !== 'running' && shared.context.state !== 'closed') await shared.context.resume();
}

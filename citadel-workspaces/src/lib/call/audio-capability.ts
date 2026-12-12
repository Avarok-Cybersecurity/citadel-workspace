/**
 * Whether this browser can carry a call at all, and what to tell the person when it cannot.
 */
import { iosVersion } from '@/lib/push/support';
import { trackGenerator, trackProcessor } from './track-transforms';

/** The first iOS whose browsers can encode and decode a call's sound (WebCodecs audio). */
const IOS_WITH_CALLS: number = 26;

function hasAudioWorklet(): boolean {
  return typeof globalThis.AudioContext === 'function' && typeof globalThis.AudioWorkletNode === 'function';
}

/**
 * Whether sound can be both captured and played: through track transforms, or through the call's
 * audio worklets in a browser without them. A call is a conversation, so this gates calling
 * entirely rather than reporting a video-only call.
 */
export function canCarryAudio(): boolean {
  return (trackProcessor() !== null && trackGenerator() !== null) || hasAudioWorklet();
}

/** What to do about a browser that cannot make calls: update the phone, or use another browser. */
export function cannotCallReason(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): string {
  const ios: [number, number] | null = iosVersion(nav.userAgent, nav.maxTouchPoints);
  // Every browser on an iPhone or iPad is Safari's engine, so another browser would not help.
  if (ios !== null && ios[0] < IOS_WITH_CALLS) {
    return `Calls need iOS ${IOS_WITH_CALLS} or later. Update this device in Settings, then try again.`;
  }
  if (/Android/.test(nav.userAgent)) return 'This browser cannot make calls. Open this page in Chrome.';
  return 'This browser cannot make calls. Use the latest Chrome, Edge, Safari or Firefox.';
}

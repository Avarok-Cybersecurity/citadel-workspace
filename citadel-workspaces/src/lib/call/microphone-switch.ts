/**
 * Take sound from another microphone in the middle of a call.
 *
 * The call is not restarted: a new track is captured from the chosen device, put in the old one's
 * place in the local stream and the capture pump, and the old one is stopped. The encoder needs
 * nothing (AudioSend rebuilds itself for a device with another format), and no peer is told
 * anything, because what they receive is still this person's sound. The mute carries over: a
 * person who was muted stays muted on the new device, and so does one whose microphone had ended.
 */
import { MICROPHONE_CONSTRAINTS, classifyCaptureError, type CaptureFailure } from './media-capture';

/** What the switch needs from the session, stated rather than reached for. */
export interface MicrophoneSwitchHost {
  isClosed: () => boolean;
  stream: () => MediaStream | null;
  pump: () => { replaceAudio: (track: MediaStreamTrack) => void } | null;
  onTrackEnded: (track: MediaStreamTrack) => void;
  /** The browser's capture: getUserMedia, in production `acquireMicrophone`. */
  acquire: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
}

export function acquireMicrophone(constraints: MediaStreamConstraints): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(constraints);
}

/** The constraints for `deviceId`; '' is the system default. */
export function microphoneConstraints(deviceId: string): MediaStreamConstraints {
  return { audio: deviceId === '' ? MICROPHONE_CONSTRAINTS : { ...MICROPHONE_CONSTRAINTS, deviceId: { exact: deviceId } }, video: false };
}

/** Null once the call takes sound from `deviceId`; the reason it could not, otherwise. */
export async function switchMicrophone(deviceId: string, host: MicrophoneSwitchHost): Promise<CaptureFailure | null> {
  let captured: MediaStream;
  try {
    captured = await host.acquire(microphoneConstraints(deviceId));
  } catch (error) {
    return classifyCaptureError(error);
  }
  const next: MediaStreamTrack | undefined = captured.getAudioTracks()[0];
  const stream: MediaStream | null = host.stream();
  const pump: ReturnType<MicrophoneSwitchHost['pump']> = host.pump();
  // The call ended while the device was opening: nothing to put it in, and its light must go off.
  if (next === undefined || host.isClosed() || stream === null || pump === null) {
    for (const track of captured.getTracks()) track.stop();
    return next === undefined ? classifyCaptureError(new DOMException('no audio track', 'NotFoundError')) : null;
  }
  // A copy: removing tracks below must not empty the list of tracks to stop.
  const previous: MediaStreamTrack[] = [...stream.getAudioTracks()];
  // An ended track counts as off: the app announced the microphone off when it ended, and a new
  // one that came up sending would be heard while the button and every peer said muted.
  next.enabled = previous.every((track: MediaStreamTrack): boolean => track.enabled && track.readyState === 'live');
  next.addEventListener('ended', (): void => host.onTrackEnded(next));
  for (const track of previous) stream.removeTrack(track);
  stream.addTrack(next);
  pump.replaceAudio(next);
  // Stopped last, after the pump has let go of it; stop() fires no `ended`, so no device-lost notice.
  for (const track of previous) track.stop();
  return null;
}

/**
 * What processes a microphone before this app sees a sample, as far as the browser will say.
 *
 * One browser version does not capture the same way on every system: echo cancellation, gain
 * and noise suppression can run in the browser's own engine or be handed to the system's voice
 * processing, and each can deliver digital silence where the other delivers a voice. The track's
 * settings and the system family are what a pasted report needs to tell those apart. Neither
 * names a device or a person.
 *
 * Pure: settings and a user agent in, values and words out.
 */

export interface MicProcessing {
  /** A boolean, or the mode a newer browser names instead (for one, "remote-only"). */
  echoCancellation: boolean | string | null;
  autoGainControl: boolean | null;
  noiseSuppression: boolean | null;
  /** Null where the browser does not report it, which is most of them. */
  voiceIsolation: boolean | null;
}

const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

/** The processing fields of a track's `getSettings()`; anything absent or of another type is null. */
export function processingOf(settings: Record<string, unknown>): MicProcessing {
  const echo: unknown = settings.echoCancellation;
  return {
    echoCancellation: typeof echo === 'boolean' || typeof echo === 'string' ? echo : null,
    autoGainControl: flag(settings.autoGainControl),
    noiseSuppression: flag(settings.noiseSuppression),
    voiceIsolation: flag(settings.voiceIsolation),
  };
}

function said(value: boolean | string | null): string {
  if (value === null) return 'not reported';
  // A mode's name is the browser's own word; kept short so a page cannot be made to print a paragraph.
  if (typeof value === 'string') return `"${value.slice(0, 24)}"`;
  return value ? 'on' : 'off';
}

export function processingText(p: MicProcessing): string {
  return `echo cancellation ${said(p.echoCancellation)}, auto gain ${said(p.autoGainControl)}, `
    + `noise suppression ${said(p.noiseSuppression)}, voice isolation ${said(p.voiceIsolation)}`;
}

/** The system family from a user agent, and nothing finer: no version, no device. */
export function platformLabel(userAgent: string): string {
  if (/Windows/.test(userAgent)) return 'Windows';
  if (/Android/.test(userAgent)) return 'Android';
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'iOS';
  if (/CrOS/.test(userAgent)) return 'ChromeOS';
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'macOS';
  if (/Linux/.test(userAgent)) return 'Linux';
  return 'unknown system';
}

/** The browser's frame counts for a track: what the device produced, and what reached the track. */
export interface TrackFrames {
  delivered: number;
  total: number;
}

/**
 * A track's `stats`, where the browser has it (Chromium does, for audio: deliveredFrames and
 * totalFrames; checked in 159). Read by field, not assumed: anything else is null.
 */
export function framesOf(stats: unknown): TrackFrames | null {
  if (typeof stats !== 'object' || stats === null) return null;
  const { deliveredFrames: delivered, totalFrames: total } = stats as { deliveredFrames?: unknown; totalFrames?: unknown };
  return typeof delivered === 'number' && typeof total === 'number' ? { delivered, total } : null;
}

export interface DeliveryCount { at: number; deviceId: string | null; delivered: number }

/** Frames a second between two counts of one device's track; null without two, or across a change of device. */
export function deliveryRate(before: DeliveryCount | null, now: DeliveryCount | null): number | null {
  if (before === null || now === null || before.deviceId !== now.deviceId) return null;
  const seconds: number = (now.at - before.at) / 1000;
  return seconds <= 0 || now.delivered < before.delivered ? null : (now.delivered - before.delivered) / seconds;
}

/** "delivering 48000 frames/s (12 of 480000 not delivered)", or that the browser keeps no count. */
export function deliveryText(frames: TrackFrames | null, perSecond: number | null): string {
  if (frames === null) return 'not counted by this browser';
  const rate: string = perSecond === null ? 'measuring' : perSecond === 0 ? 'none in the last second' : `${Math.round(perSecond)} frames/s`;
  return `${rate} (${frames.total - frames.delivered} of ${frames.total} not delivered)`;
}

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

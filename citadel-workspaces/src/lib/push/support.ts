/**
 * Whether this browser can receive Web Push, from facts about it (pure; push-browser.ts reads
 * them). iOS and iPadOS deliver Web Push only to a web app added to the Home Screen, from 16.4.
 */

export type PushSupport =
  | { kind: 'supported' }
  /** iOS/iPadOS 16.4+ in a browser tab: it must be added to the Home Screen and opened from there. */
  | { kind: 'ios-needs-home-screen' }
  /** iOS/iPadOS before 16.4: no Web Push at all. */
  | { kind: 'ios-too-old' }
  /** No service worker, Push API or notifications (or the app's worker is not running). */
  | { kind: 'unsupported' }
  /** The person blocked notifications for this site; only the browser's settings undo that. */
  | { kind: 'denied' };

export interface PushEnvironment {
  userAgent: string;
  maxTouchPoints: number;
  /** Running as an installed app (display-mode standalone, or iOS `navigator.standalone`). */
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: NotificationPermission | null;
}

const IOS_MIN: readonly [number, number] = [16, 4];

/** The iOS/iPadOS version, or null when this is not iOS. iPadOS asks for desktop sites and says "Macintosh". */
export function iosVersion(userAgent: string, maxTouchPoints: number): [number, number] | null {
  const touchMac: boolean = /Macintosh/.test(userAgent) && maxTouchPoints > 1;
  if (!/iPhone|iPad|iPod/.test(userAgent) && !touchMac) return null;
  const os: RegExpMatchArray | null = userAgent.match(/OS (\d+)_(\d+)/);
  const version: RegExpMatchArray | null = os ?? userAgent.match(/Version\/(\d+)\.(\d+)/);
  return version === null ? [0, 0] : [Number(version[1]), Number(version[2])];
}

export function pushSupport(env: PushEnvironment): PushSupport {
  const ios: [number, number] | null = iosVersion(env.userAgent, env.maxTouchPoints);
  if (ios !== null) {
    if (ios[0] < IOS_MIN[0] || (ios[0] === IOS_MIN[0] && ios[1] < IOS_MIN[1])) return { kind: 'ios-too-old' };
    if (!env.standalone) return { kind: 'ios-needs-home-screen' };
  }
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return { kind: 'unsupported' };
  if (env.permission === 'denied') return { kind: 'denied' };
  return { kind: 'supported' };
}

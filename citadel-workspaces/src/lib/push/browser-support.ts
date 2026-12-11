/**
 * The facts support.ts decides from, read from this browser. Light on purpose: the entry chunk
 * imports it (onboarding-seam.ts) to answer "unsupported" before anything heavy loads.
 */
import { pushSupport, type PushSupport } from './support';

/** Opened as an installed app, not in a browser tab. */
export function runningInstalled(): boolean {
  const iosStandalone: unknown = (navigator as Navigator & { standalone?: unknown }).standalone;
  return iosStandalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

export function browserPushSupport(): PushSupport {
  const hasNotification: boolean = 'Notification' in window;
  return pushSupport({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: runningInstalled(),
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification,
    permission: hasNotification ? Notification.permission : null,
  });
}

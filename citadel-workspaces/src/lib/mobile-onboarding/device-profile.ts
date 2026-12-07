/**
 * What kind of device and browser this page is running in: the one place the app decides
 * "phone or computer", "installed or not" and "inside another app or not".
 *
 * Pure: it reads only the signals handed in (`readDeviceSignals` takes them from the
 * page), so every rule below is tested against real user-agent strings without a DOM.
 *
 * There is no fallback kind. A device none of the rules places is `unknown`, and every
 * consumer has to say what it does then (PCND): treating it as a computer would hand a
 * phone a download it cannot run, and treating it as a phone would take a working
 * desktop agent away.
 */
import { detectStandalone } from '@/components/pwa/install-prompt-store';

export interface DeviceSignals {
  readonly userAgent: string;
  readonly platform: string;
  readonly maxTouchPoints: number;
  /** Running as an installed app (display-mode standalone, or iOS `navigator.standalone`). */
  readonly standalone: boolean;
}

export type MobileOs = 'ios' | 'android';
/** `safari` only for Safari itself on iOS; `chromium` for Chrome-family browsers on Android. */
export type MobileBrowser = 'safari' | 'chromium' | 'other';
/** An app that opened the link in its own web view, where installing is impossible. */
export type InAppBrowser = 'instagram' | 'facebook' | 'linkedin' | 'tiktok' | 'snapchat' | 'twitter' | 'line' | 'wechat' | 'google-app' | 'webview';

export type DeviceProfile =
  | { readonly kind: 'desktop' }
  | {
      readonly kind: 'mobile';
      readonly os: MobileOs;
      readonly browser: MobileBrowser;
      readonly installed: boolean;
      readonly inApp: InAppBrowser | null;
    }
  | { readonly kind: 'unknown'; readonly userAgent: string };

/** Named apps first: each also matches the bare web-view rule, which names none. */
const IN_APP_TOKENS: ReadonlyArray<readonly [InAppBrowser, RegExp]> = [
  ['instagram', /\bInstagram\b/],
  ['facebook', /\bFBAN\/|\bFBAV\/|\bFB_IAB\//],
  ['linkedin', /\bLinkedInApp\b/],
  ['tiktok', /\bBytedanceWebview\b|\bmusical_ly\b|\bTikTok\b/],
  ['snapchat', /\bSnapchat\b/],
  ['twitter', /\bTwitter for (iPhone|iPad|Android)\b/],
  ['line', /\bLine\/\d/],
  ['wechat', /\bMicroMessenger\b/],
  ['google-app', /\bGSA\/\d/],
];

const IOS_OTHER_BROWSERS: RegExp = /\b(CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|DuckDuckGo)\//;

function mobileOs(s: DeviceSignals): MobileOs | null {
  if (/\b(iPhone|iPad|iPod)\b/.test(s.userAgent)) return 'ios';
  // iPadOS reports a Mac; only the touch screen gives it away (Macs report 0).
  if (/\bMacintosh\b/.test(s.userAgent) && s.maxTouchPoints > 1) return 'ios';
  if (/\bAndroid\b/.test(s.userAgent)) return 'android';
  return null;
}

function isDesktop(ua: string): boolean {
  return /\bWindows NT\b|\bMacintosh\b|\bX11\b|\bCrOS\b/.test(ua);
}

function inAppBrowser(os: MobileOs, s: DeviceSignals): InAppBrowser | null {
  if (s.standalone) return null;
  for (const [app, token] of IN_APP_TOKENS) if (token.test(s.userAgent)) return app;
  // A web view without a name: Android marks it `wv`; on iOS, WKWebView omits Safari's token
  // (Gmail's viewer is one). An installed app is excluded above: it is not someone else's view.
  if (os === 'android' && /;\s*wv\)/.test(s.userAgent)) return 'webview';
  if (os === 'ios' && !/\bSafari\//.test(s.userAgent)) return 'webview';
  return null;
}

function mobileBrowser(os: MobileOs, ua: string): MobileBrowser {
  if (os === 'ios') return IOS_OTHER_BROWSERS.test(ua) || !/\bSafari\//.test(ua) ? 'other' : 'safari';
  return /\bChrome\/\d/.test(ua) && !/\bFirefox\//.test(ua) ? 'chromium' : 'other';
}

export function detectDeviceProfile(s: DeviceSignals): DeviceProfile {
  const os: MobileOs | null = mobileOs(s);
  if (os !== null) {
    return { kind: 'mobile', os, browser: mobileBrowser(os, s.userAgent), installed: s.standalone, inApp: inAppBrowser(os, s) };
  }
  if (isDesktop(s.userAgent)) return { kind: 'desktop' };
  return { kind: 'unknown', userAgent: s.userAgent };
}

/** The signals from this page. */
export function readDeviceSignals(nav: Navigator): DeviceSignals {
  return {
    userAgent: nav.userAgent ?? '',
    platform: nav.platform ?? '',
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    standalone: detectStandalone(),
  };
}

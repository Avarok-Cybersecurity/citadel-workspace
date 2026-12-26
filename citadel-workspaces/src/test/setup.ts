// Test setup file
import '@testing-library/jest-dom';
import './workspace-codec-setup';
import './focus-restore-settles';
import { beforeEach } from 'vitest';
import { BILLING_META, TENANT_DOMAIN_META, TURNSTILE_SITE_KEY_META } from '@/lib/deployment/page-meta';

/**
 * The deployment's meta tags (lib/deployment/page-meta.ts), as a server fills them in. jsdom's
 * page is served by nobody, so without these every read of the tenant domain throws -- which is
 * the production behaviour for a page served without them, and not what most tests are about.
 * Production's values, so existing expectations (`acme.work.avarok.net`) hold; the Turnstile key
 * is Cloudflare's always-pass testing key. Filled once now, for what a test file computes at
 * import, and again before each test because some tests clear `document.head`; a test about
 * these tags sets or removes them itself. `citadel-deployment` is left empty: a page not served
 * by the hosted Worker.
 */
const TEST_PAGE_META: ReadonlyArray<readonly [string, string]> = [
  [TENANT_DOMAIN_META, 'work.avarok.net'],
  [TURNSTILE_SITE_KEY_META, '1x00000000000000000000AA'],
  [BILLING_META, 'enabled'],
];

function fillTestPageMeta(): void {
  for (const [name, content] of TEST_PAGE_META) {
    document.head.querySelectorAll(`meta[name="${name}"]`).forEach((m) => m.remove());
    const meta: HTMLMetaElement = document.createElement('meta');
    meta.name = name;
    meta.content = content;
    document.head.appendChild(meta);
  }
}

if (typeof document !== 'undefined') {
  fillTestPageMeta();
  beforeEach(fillTestPageMeta);
}

/**
 * jsdom does not implement matchMedia.
 *
 * Anything using useIsMobile — the sidebar, the responsive layout shells —
 * throws "window.matchMedia is not a function" on render without this. Shimmed
 * in the environment rather than mocked per component, because it is a gap in
 * jsdom rather than something about our code, and stubbing it inside a test
 * would mean testing a component with its responsive behaviour removed.
 *
 * Reports "not matching", i.e. the desktop branch of every query. A test that
 * cares about the mobile branch should override this for itself, so that
 * intent is visible in the test rather than assumed from a default here.
 */
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

/**
 * jsdom's user agent ("Mozilla/5.0 (darwin) ... jsdom/x") names no real browser, so the
 * device detection that picks the agent transport (lib/mobile-onboarding/device-profile.ts)
 * rightly calls it an unknown platform and refuses to connect. The suite runs as desktop
 * Chrome on Linux, CI's platform: not a Mac, so keyboard hints stay Ctrl as jsdom's own
 * agent left them. A test about phones or Macs sets its own.
 */
if (typeof navigator !== 'undefined') {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    get: (): string => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
  });
}

/**
 * jsdom does not implement the Pointer Capture API.
 *
 * Anything that drags calls `setPointerCapture` on pointerdown — Sonner's
 * swipe-to-dismiss, and the theme editor's colour wheel. Without these, a plain
 * click on a toast action throws inside an event listener, which vitest reports
 * as an unhandled error and explicitly warns can cause false positives: the test
 * still passes while an exception escapes mid-interaction.
 *
 * No-ops rather than a real implementation. Capture only affects where
 * subsequent pointer events are routed, and jsdom dispatches directly to the
 * target anyway, so nothing under test depends on the behaviour — only on the
 * methods existing.
 */
if (typeof Element !== 'undefined' && !Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = function setPointerCapture(): void {};
  Element.prototype.releasePointerCapture = function releasePointerCapture(): void {};
  Element.prototype.hasPointerCapture = function hasPointerCapture(): false {
    return false;
  };
}

// jsdom implements neither ResizeObserver nor layout, so a component that
// measures itself throws on import rather than failing an assertion — which
// reads as "the component is broken" rather than "the environment lacks an
// API". Elements report 0 height here, so anything asserting on the measured
// value must set offsetHeight explicitly rather than trusting this.
if (!('ResizeObserver' in globalThis)) {
  class TestResizeObserver implements ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = TestResizeObserver;
}

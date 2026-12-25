/**
 * Whether this browser's WebTransport reaches our relays. Browsers' WebTransport is post-quantum
 * only (owner decision, 2026-12-25): Chromium (Chrome, Edge and the rest) offers no post-quantum
 * group on WebTransport, so the relays refuse it and an in-page agent there stays on WebSocket by
 * design. Safari and Firefox are admitted, and an installed agent is never a browser.
 *
 * The refused handshake cannot be told from an unreachable relay where the page sees it (both are
 * a WebTransportError opening the session), so the engine is read from the browser's identity,
 * here and nowhere else. Pure: the device read is browser-webtransport-device.ts.
 */
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { WebTransportState } from 'citadel-internal-service-wasm-client';

export type BrowserWebTransport = 'post-quantum' | 'refused';

export interface BrowserIdentity {
  readonly userAgent: string;
  /** `navigator.userAgentData.brands`, where the browser has them; null where it has none. */
  readonly brands: readonly string[] | null;
}

/** Chromium refused, by its brand where the browser lists brands, else by its user agent. iOS browsers are WebKit. */
export function webTransportOfBrowser(id: BrowserIdentity): BrowserWebTransport {
  const chromium: boolean = id.brands !== null && id.brands.length > 0
    ? id.brands.includes('Chromium')
    : /\b(?:Chrome|Chromium)\/\d/.test(id.userAgent);
  return chromium ? 'refused' : 'post-quantum';
}

/** Only an in-page agent uses the browser's WebTransport; an installed one is native and unaffected. */
export function webTransportRefusedHere(mode: AgentMode, browser: BrowserWebTransport): boolean {
  return mode === 'worker' && browser === 'refused';
}

/** A relay's WebTransport edge as the page shows it: one this browser can never use says so, not "Unreachable". */
export type WtShownState = WebTransportState | 'not_in_browser';

export function shownWtState(state: WebTransportState, refusedHere: boolean): WtShownState {
  return refusedHere && state !== 'active' ? 'not_in_browser' : state;
}

/**
 * Which browsers' WebTransport our relays admit (browser-webtransport.ts): Chromium is refused,
 * by its brand where the browser lists brands, else by its user agent; Safari, Firefox and every
 * iOS browser (WebKit) are admitted. Only an in-page agent is affected.
 */
import { describe, expect, it } from 'vitest';
import { shownWtState, webTransportOfBrowser, webTransportRefusedHere } from '../browser-webtransport';

const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  edgeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.2903.68 Mobile/15E148 Safari/605.1.15',
} as const;

describe("a browser's WebTransport", () => {
  it.each([
    ['Chrome', UA.chromeMac, 'refused'], ['Edge', UA.edgeWin, 'refused'], ['Chrome on Android', UA.chromeAndroid, 'refused'],
    ['Safari', UA.safariMac, 'post-quantum'], ['Firefox', UA.firefox, 'post-quantum'],
    ['Chrome on iOS (WebKit)', UA.chromeIos, 'post-quantum'], ['Edge on iOS (WebKit)', UA.edgeIos, 'post-quantum'],
  ] as const)('%s by its user agent: %s', (_name, userAgent, expected) => {
    expect(webTransportOfBrowser({ userAgent, brands: null })).toBe(expected);
  });

  it('trusts the brands over the user agent where the browser lists them', () => {
    expect(webTransportOfBrowser({ userAgent: UA.safariMac, brands: ['Not A(Brand', 'Chromium', 'Microsoft Edge'] })).toBe('refused');
    expect(webTransportOfBrowser({ userAgent: UA.chromeMac, brands: ['Not A(Brand', 'SomeEngine'] })).toBe('post-quantum');
    expect(webTransportOfBrowser({ userAgent: UA.chromeMac, brands: [] })).toBe('refused');
  });

  it('is refused here only for an in-page agent in a refused browser', () => {
    expect(webTransportRefusedHere('worker', 'refused')).toBe(true);
    expect(webTransportRefusedHere('loopback', 'refused')).toBe(false);
    expect(webTransportRefusedHere('undecided', 'refused')).toBe(false);
    expect(webTransportRefusedHere('worker', 'post-quantum')).toBe(false);
  });

  it('shows an edge this browser cannot use as not used, unless it is in use', () => {
    expect(shownWtState('unreachable', true)).toBe('not_in_browser');
    expect(shownWtState('standby', true)).toBe('not_in_browser');
    expect(shownWtState('active', true)).toBe('active');
    expect(shownWtState('unreachable', false)).toBe('unreachable');
  });
});

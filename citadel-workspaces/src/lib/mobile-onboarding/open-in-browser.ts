/**
 * Leaving another app's web view for the phone's browser.
 *
 * Android has a way in: an `intent:` URL naming Chrome's package, which most in-app browsers
 * hand to the system. If Chrome is missing, the fallback URL reopens the page where it is.
 * iOS has no equivalent a page may rely on, so there the person is told which menu to use, and
 * can copy the link either way.
 *
 * Only http(s) pages are converted; anything else is refused rather than re-schemed.
 */
export function chromeIntentUrl(href: string): string {
  const url: URL = new URL(href);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`only a web page can be reopened in Chrome (got ${url.protocol})`);
  }
  const scheme: string = url.protocol.slice(0, -1);
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.href)};end`;
}

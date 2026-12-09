import { describe, it, expect } from 'vitest';
import { chromeIntentUrl } from '../open-in-browser';

describe('chromeIntentUrl', () => {
  it('reopens the same page, query included, in Chrome, falling back to the page itself', () => {
    const href: string = 'https://app.example.test/?join=1&server=acme.example.test';
    expect(chromeIntentUrl(href)).toBe(
      'intent://app.example.test/?join=1&server=acme.example.test#Intent;scheme=https;package=com.android.chrome;' +
        `S.browser_fallback_url=${encodeURIComponent(href)};end`,
    );
  });

  it('keeps a port', () => {
    expect(chromeIntentUrl('http://localhost:5291/')).toMatch(/^intent:\/\/localhost:5291\/#Intent;scheme=http;/);
  });

  it('refuses anything that is not a web page', () => {
    expect(() => chromeIntentUrl('javascript:alert(1)')).toThrow(/web page/);
  });
});

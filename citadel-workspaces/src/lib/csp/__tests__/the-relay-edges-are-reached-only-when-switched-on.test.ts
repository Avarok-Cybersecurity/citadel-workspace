import { describe, expect, it } from 'vitest';
import { withWtEdges } from '../wt-edges';

const CSP: string = "default-src 'self'; connect-src 'self' wss://*.work.avarok.net https://cloudflareinsights.com; frame-src 'none'";

describe("the page may reach our relays' WebTransport edges only when switched on (WT_EDGES)", () => {
  it('adds nothing when unset or empty, which is the default everywhere', () => {
    expect(withWtEdges(CSP, undefined)).toBe(CSP);
    expect(withWtEdges(CSP, '')).toBe(CSP);
  });

  it("names the edges in connect-src exactly where the Worker and nginx do", () => {
    expect(withWtEdges(CSP, 'https://*.wt.avarok.net')).toBe(
      "default-src 'self'; connect-src 'self' wss://*.work.avarok.net https://*.wt.avarok.net https://cloudflareinsights.com; frame-src 'none'",
    );
  });

  it.each([
    ['a bare scheme', 'https:'],
    ['a bare wildcard', 'https://*'],
    ['a one-label domain', 'https://*.avarok'],
    ['plain http', 'http://*.wt.avarok.net'],
    ['a named host', 'https://turn1.wt.avarok.net'],
    ['a second source smuggled in', 'https://*.wt.avarok.net https://evil.example'],
    ['a directive smuggled in', 'https://*.wt.avarok.net; script-src *'],
  ])('refuses %s', (_label: string, value: string) => {
    expect(() => withWtEdges(CSP, value)).toThrow(/WT_EDGES/);
  });
});

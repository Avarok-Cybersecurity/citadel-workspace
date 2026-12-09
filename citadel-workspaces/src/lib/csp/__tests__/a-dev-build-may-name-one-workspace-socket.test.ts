import { describe, expect, it } from 'vitest';
import { withDevWorkspaceSocket } from '../dev-workspace-socket';

const CSP: string = "default-src 'self'; connect-src 'self' wss://*.work.avarok.net https://cloudflareinsights.com; frame-src 'none'";

describe('a dev build may let the in-page agent reach one named workspace socket', () => {
  it('adds nothing when none is named', () => {
    expect(withDevWorkspaceSocket(CSP, undefined)).toBe(CSP);
  });

  it('adds exactly the named origin to connect-src, and nowhere else', () => {
    const csp: string = withDevWorkspaceSocket(CSP, 'ws://127.0.0.1:4801');
    expect(csp).toBe("default-src 'self'; connect-src 'self' wss://*.work.avarok.net https://cloudflareinsights.com ws://127.0.0.1:4801; frame-src 'none'");
  });

  it.each([
    ['a bare scheme', 'ws:'],
    ['a wildcard host', 'ws://*:4801'],
    ['a wildcard port', 'ws://127.0.0.1:*'],
    ['no port', 'wss://phone-e2e.test'],
    ['a path', 'ws://127.0.0.1:4801/ws'],
    ['another scheme', 'https://127.0.0.1:4801'],
    ['a second source smuggled in', 'ws://127.0.0.1:4801 https://evil.example'],
    ['a directive smuggled in', "ws://127.0.0.1:4801; script-src *"],
    ['an empty value', ''],
  ])('refuses %s', (_label: string, origin: string) => {
    expect(() => withDevWorkspaceSocket(CSP, origin)).toThrow(/DEV_WORKSPACE_SOCKET/);
  });
});

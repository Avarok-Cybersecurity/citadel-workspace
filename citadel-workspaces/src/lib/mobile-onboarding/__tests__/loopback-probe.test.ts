// @vitest-environment node
/**
 * The probe against real sockets: a WebSocket server that answers, a port nothing listens on,
 * and a TCP listener that accepts and never upgrades (an agent that hangs). Only the browser's
 * permission object is a stand-in, because node has none; its shape is the Permissions API's.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server, type Socket } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { probeLoopbackAgent, promptingFor, type LoopbackProbeDeps, type ProbeSocket } from '../loopback-probe';
import { createLoopbackDialLedger, type LoopbackDialLedger } from '@/lib/loopback-permission';

// Test bound (PCND): far above a loopback handshake, far below the suite's timeout.
const TIMEOUT_MS: number = 400;
const openSocket = (url: string): ProbeSocket => new WebSocket(url) as unknown as ProbeSocket;
const closers: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(closers.splice(0).map((c) => c())); });

function permissions(state: PermissionState | 'none'): Permissions | undefined {
  if (state === 'none') return undefined;
  return { query: async () => ({ state, addEventListener(): void {}, removeEventListener(): void {} }) } as unknown as Permissions;
}

async function answeringAgent(): Promise<string> {
  const server: WebSocketServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => server.once('listening', () => r()));
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  const { port } = server.address() as { port: number };
  return `ws://127.0.0.1:${port}`;
}

async function listener(onSocket: (s: Socket) => void): Promise<{ url: string; server: Server }> {
  const sockets: Socket[] = [];
  const server: Server = createServer((s) => { sockets.push(s); onSocket(s); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  closers.push(() => new Promise<void>((r) => { sockets.forEach((s) => s.destroy()); server.close(() => r()); }));
  const { port } = server.address() as { port: number };
  return { url: `ws://127.0.0.1:${port}`, server };
}

describe('probeLoopbackAgent', () => {
  it('reports an agent that completes the handshake as answering', async () => {
    const url: string = await answeringAgent();
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('answers');
    expect(await probeLoopbackAgent({ permissions: permissions('none'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('answers');
  });

  it('reports a port nothing listens on as silent', async () => {
    const { url, server } = await listener(() => undefined);
    await new Promise<void>((r) => server.close(() => r()));
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('silent');
  });

  it('reports an agent that never finishes the handshake as silent, within the bound', async () => {
    const { url } = await listener(() => undefined);
    const started: number = Date.now();
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('silent');
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS * 4);
  });

  // A page served from loopback reaches loopback with no permission at all, whatever the reading
  // says. Chrome reads `denied` there after any grantPermissions call, which denies every
  // permission it does not list (measured on Chrome 147: denied, and the socket opened).
  it('reports an agent that answers as answering even where the permission reads denied', async () => {
    const url: string = await answeringAgent();
    expect(await probeLoopbackAgent({ permissions: permissions('denied'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('answers');
  });

  it('names the browser as the obstacle when the permission is denied and nothing answers', async () => {
    const { url, server } = await listener((s) => s.destroy());
    server.close();
    expect(await probeLoopbackAgent({ permissions: permissions('denied'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('blocked-by-browser');
  });

  it('reports silence, not the browser, when nothing answers and the permission is not denied', async () => {
    const { url, server } = await listener((s) => s.destroy());
    server.close();
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('silent');
  });

  it('dials when the browser has yet to ask, which is how the permission is requested', async () => {
    let dialled: number = 0;
    const counting = (url: string): ProbeSocket => { dialled += 1; return openSocket(url); };
    const url: string = await answeringAgent();
    expect(await probeLoopbackAgent({ permissions: permissions('prompt'), url, openSocket: counting, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('answers');
    expect(dialled).toBe(1);
  });

  it('tells the ledger a dial waited on the prompt, so a grant reloads; a granted dial does not', async () => {
    const url: string = await answeringAgent();
    const prompted: LoopbackDialLedger = createLoopbackDialLedger();
    await probeLoopbackAgent({ permissions: permissions('prompt'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: prompted, whilePrompting: 'dial' });
    expect(prompted.actionOnGrant()).toBe('reload');
    const granted: LoopbackDialLedger = createLoopbackDialLedger();
    await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: granted, whilePrompting: 'dial' });
    expect(granted.actionOnGrant()).toBe('probe');
  });

  it('does not dial while the browser has yet to ask, when the person is to be told first', async () => {
    let dialled: number = 0;
    const counting = (url: string): ProbeSocket => { dialled += 1; return openSocket(url); };
    const url: string = await answeringAgent();
    const ledger: LoopbackDialLedger = createLoopbackDialLedger();
    expect(await probeLoopbackAgent({ permissions: permissions('prompt'), url, openSocket: counting, timeoutMs: TIMEOUT_MS, dials: ledger, whilePrompting: 'wait-to-be-asked' })).toBe('permission-not-asked');
    expect(dialled).toBe(0);
    // Nothing waited on a prompt, so a later grant needs no fresh page.
    expect(ledger.actionOnGrant()).toBe('probe');
    // Granted or ungated, the same option dials as usual.
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket: counting, timeoutMs: TIMEOUT_MS, dials: ledger, whilePrompting: 'wait-to-be-asked' })).toBe('answers');
  });

  // The dev and self-hosted stacks: the page is served from loopback and reaches its agent through
  // its own same-origin /ws proxy, which no browser permission gates. CI's Chromium reads `prompt`.
  it('dials from a page served on loopback even while the browser has yet to ask', async () => {
    const url: string = await answeringAgent();
    for (const host of ['localhost:5291', '127.0.0.1:8080', '[::1]:5291']) {
      const whilePrompting: LoopbackProbeDeps['whilePrompting'] = promptingFor(host, 'wait-to-be-asked');
      expect(await probeLoopbackAgent({ permissions: permissions('prompt'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting })).toBe('answers');
    }
    expect(promptingFor('work.avarok.net', 'wait-to-be-asked')).toBe('wait-to-be-asked');
    expect(promptingFor('work.avarok.net', 'dial')).toBe('dial');
  });

  // WebKit's mixed-content block, as measured in Playwright WebKit from an https page: the error
  // fires while the socket still reads CONNECTING, and no close follows. Node's `ws` cannot be
  // made to do that, so this one socket is a stand-in with the browser's observed sequence.
  it('names a dial the browser refused before any network as not allowed here', async () => {
    const refusedBeforeDialling = (): ProbeSocket => {
      const s: ProbeSocket = { onopen: null, onmessage: null, onerror: null, onclose: null, readyState: 0, close(): void {} };
      queueMicrotask((): void => (s.onerror as (() => void) | null)?.());
      return s;
    };
    const started: number = Date.now();
    expect(await probeLoopbackAgent({ permissions: permissions('none'), url: 'ws://127.0.0.1:1', openSocket: refusedBeforeDialling, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('not-allowed-here');
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS);
    // A denied permission already names the browser, and outranks it.
    expect(await probeLoopbackAgent({ permissions: permissions('denied'), url: 'ws://127.0.0.1:1', openSocket: refusedBeforeDialling, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).toBe('blocked-by-browser');
  });

  it('refuses a bound that is not a positive, finite number', async () => {
    for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(probeLoopbackAgent({ permissions: undefined, url: 'ws://127.0.0.1:1', openSocket, timeoutMs, dials: createLoopbackDialLedger(), whilePrompting: 'dial' })).rejects.toThrow(/timeoutMs/);
    }
  });
});

// @vitest-environment node
/**
 * The probe against real sockets: a WebSocket server that answers, a port nothing listens on,
 * and a TCP listener that accepts and never upgrades (an agent that hangs). Only the browser's
 * permission object is a stand-in, because node has none; its shape is the Permissions API's.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server, type Socket } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { probeLoopbackAgent, type ProbeSocket } from '../loopback-probe';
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
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('answers');
    expect(await probeLoopbackAgent({ permissions: permissions('none'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('answers');
  });

  it('reports a port nothing listens on as silent', async () => {
    const { url, server } = await listener(() => undefined);
    await new Promise<void>((r) => server.close(() => r()));
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('silent');
  });

  it('reports an agent that never finishes the handshake as silent, within the bound', async () => {
    const { url } = await listener(() => undefined);
    const started: number = Date.now();
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('silent');
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS * 4);
  });

  // A page served from loopback reaches loopback with no permission at all, whatever the reading
  // says. Chrome reads `denied` there after any grantPermissions call, which denies every
  // permission it does not list (measured on Chrome 147: denied, and the socket opened).
  it('reports an agent that answers as answering even where the permission reads denied', async () => {
    const url: string = await answeringAgent();
    expect(await probeLoopbackAgent({ permissions: permissions('denied'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('answers');
  });

  it('names the browser as the obstacle when the permission is denied and nothing answers', async () => {
    const { url, server } = await listener((s) => s.destroy());
    server.close();
    expect(await probeLoopbackAgent({ permissions: permissions('denied'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('blocked-by-browser');
  });

  it('reports silence, not the browser, when nothing answers and the permission is not denied', async () => {
    const { url, server } = await listener((s) => s.destroy());
    server.close();
    expect(await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('silent');
  });

  it('dials when the browser has yet to ask, which is how the permission is requested', async () => {
    let dialled: number = 0;
    const counting = (url: string): ProbeSocket => { dialled += 1; return openSocket(url); };
    const url: string = await answeringAgent();
    expect(await probeLoopbackAgent({ permissions: permissions('prompt'), url, openSocket: counting, timeoutMs: TIMEOUT_MS, dials: createLoopbackDialLedger() })).toBe('answers');
    expect(dialled).toBe(1);
  });

  it('tells the ledger a dial waited on the prompt, so a grant reloads; a granted dial does not', async () => {
    const url: string = await answeringAgent();
    const prompted: LoopbackDialLedger = createLoopbackDialLedger();
    await probeLoopbackAgent({ permissions: permissions('prompt'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: prompted });
    expect(prompted.actionOnGrant()).toBe('reload');
    const granted: LoopbackDialLedger = createLoopbackDialLedger();
    await probeLoopbackAgent({ permissions: permissions('granted'), url, openSocket, timeoutMs: TIMEOUT_MS, dials: granted });
    expect(granted.actionOnGrant()).toBe('probe');
  });

  it('refuses a bound that is not a positive, finite number', async () => {
    for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(probeLoopbackAgent({ permissions: undefined, url: 'ws://127.0.0.1:1', openSocket, timeoutMs, dials: createLoopbackDialLedger() })).rejects.toThrow(/timeoutMs/);
    }
  });
});

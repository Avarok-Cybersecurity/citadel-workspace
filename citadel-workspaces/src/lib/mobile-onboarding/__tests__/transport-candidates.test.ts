// @vitest-environment node
/**
 * The ordered candidate list: WebTransport with every stored hash, then the menu-bar link's hash
 * only when the stored ones failed, then the BRIDGE's wss address, then the in-page agent. The
 * dials are the real probes (wt-probe.ts, loopback-probe.ts) over sessions and sockets that behave
 * as each case does in a browser; only the browser constructors are fakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTransportConfig } from 'citadel-internal-service-wasm-client';
import { runCandidates, type CandidateAttempt, type TransportCandidate } from '../transport-candidates';
import { pageCandidates, type PageCandidateDeps } from '../page-candidates';
import { probeLoopbackAgent, type ProbeSocket } from '../loopback-probe';
import { probeWebTransportAgent, type ProbeSession } from '../wt-probe';
import { createLoopbackDialLedger } from '@/lib/loopback-permission';
import { webTransportEndpoint, type AgentEndpoint } from '@/lib/websocket-service/resolve-url';

const WT: AgentEndpoint = webTransportEndpoint(4433);
const BRIDGE: AgentEndpoint = { id: 'installed-agent-bridge', kind: 'websocket', url: 'wss://local.example.test:4433' };
const GOOD: string = 'a'.repeat(64);
const STALE: string = 'b'.repeat(64);
const LINK: string = 'c'.repeat(64);
// The page's bound per candidate (page-loopback.ts LOOPBACK_PROBE_TIMEOUT_MS).
const BOUND_MS: number = 1_500;
const inPage = async (): Promise<AgentTransportConfig> => ({ kind: 'worker' } as unknown as AgentTransportConfig);

/** A session the agent accepts when one of the pinned hashes is the one it serves. */
function sessionFor(served: string | 'none' | 'hangs', pinned: readonly string[]): ProbeSession {
  if (served === 'hangs') return { ready: new Promise(() => undefined), close: (): void => undefined };
  const ok: boolean = served !== 'none' && pinned.includes(served);
  return { ready: new Promise((resolve, reject) => setTimeout(() => (ok ? resolve(undefined) : reject(new Error('handshake failed'))), 1)), close: (): void => undefined };
}

function bridgeSocket(answers: boolean): ProbeSocket {
  const s: { -readonly [K in 'onopen' | 'onmessage' | 'onerror' | 'onclose' | 'readyState' | 'close']: ProbeSocket[K] } = { onopen: null, onmessage: null, onerror: null, onclose: null, readyState: 0, close(): void {} };
  setTimeout((): void => {
    if (answers) { s.readyState = 1; (s.onopen as (() => void) | null)?.(); return; }
    s.readyState = 3; (s.onerror as (() => void) | null)?.(); (s.onclose as (() => void) | null)?.();
  }, 1);
  return s;
}

interface Scene {
  served?: string | 'none' | 'hangs';
  stored?: readonly string[];
  link?: string | null;
  bridgeAnswers?: boolean;
  hasWebTransport?: boolean;
  permission?: 'prompt';
}

function list(scene: Scene, log: string[]): readonly TransportCandidate[] {
  const permissions: Permissions | undefined = scene.permission === undefined ? undefined
    : ({ query: async (): Promise<PermissionStatus> => ({ state: scene.permission } as PermissionStatus) } as unknown as Permissions);
  const deps: PageCandidateDeps = {
    endpoints: [WT, BRIDGE],
    attemptWebTransport: (endpoint, hashes): Promise<CandidateAttempt> => probeWebTransportAgent({
      permissions, url: endpoint.url, hashes, timeoutMs: BOUND_MS, dials: createLoopbackDialLedger(), whilePrompting: 'wait-to-be-asked',
      open: (_url: string, pinned: readonly string[]): ProbeSession => { log.push(`wt ${pinned.map((h) => h[0]).join('')}`); return sessionFor(scene.served ?? 'none', pinned); },
    }),
    attemptWebSocket: (url: string): Promise<CandidateAttempt> => probeLoopbackAgent({
      permissions, url, timeoutMs: BOUND_MS, dials: createLoopbackDialLedger(), whilePrompting: 'wait-to-be-asked',
      openSocket: (): ProbeSocket => { log.push('bridge'); return bridgeSocket(scene.bridgeAnswers ?? false); },
    }),
    storedHashes: async (): Promise<readonly string[]> => scene.stored ?? [],
    linkHash: (): string | null => scene.link ?? null,
    hasWebTransport: scene.hasWebTransport ?? true,
    webTransportConfig: (endpoint, answered): AgentTransportConfig => ({ kind: 'loopback-webtransport', url: endpoint.url, hashes: async () => answered } as unknown as AgentTransportConfig),
    inPageConfig: inPage,
  };
  return pageCandidates(deps);
}

async function timed(candidates: readonly TransportCandidate[]): Promise<{ winner: TransportCandidate | null; installed: CandidateAttempt; ms: number }> {
  const started: number = Date.now();
  const run: ReturnType<typeof runCandidates> = runCandidates(candidates, 'any');
  await vi.runAllTimersAsync();
  const r: Awaited<ReturnType<typeof runCandidates>> = await run;
  return { winner: r.winner, installed: r.installed, ms: Date.now() - started };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the ordered candidates', () => {
  it('connects with the stored hashes in one attempt, and pins them for the client', async () => {
    const log: string[] = [];
    const r: Awaited<ReturnType<typeof timed>> = await timed(list({ served: GOOD, stored: [STALE, GOOD] }, log));
    expect(r.winner?.id).toBe('installed-agent-wt-stored');
    expect(log).toEqual(['wt ba']);
    const config: { hashes: () => Promise<readonly string[]> } = await r.winner?.config() as unknown as { hashes: () => Promise<readonly string[]> };
    expect(await config.hashes()).toEqual([STALE, GOOD]);
  });

  it('never tries the link while a stored hash works: a link cannot displace a good one', async () => {
    const log: string[] = [];
    expect((await timed(list({ served: GOOD, stored: [GOOD], link: LINK }, log))).winner?.id).toBe('installed-agent-wt-stored');
    expect(log).toEqual(['wt a']);
  });

  it('tries the link hash only after every stored hash failed', async () => {
    const log: string[] = [];
    expect((await timed(list({ served: LINK, stored: [STALE], link: LINK }, log))).winner?.id).toBe('installed-agent-wt-link');
    expect(log).toEqual(['wt b', 'wt c']);
  });

  it('with nothing stored, dials only the link', async () => {
    const log: string[] = [];
    expect((await timed(list({ served: LINK, link: LINK }, log))).winner?.id).toBe('installed-agent-wt-link');
    expect(log).toEqual(['wt c']);
  });

  it('BRIDGE: reaches an agent released before WebTransport over the wss address', async () => {
    const log: string[] = [];
    expect((await timed(list({ served: 'none', stored: [STALE], bridgeAnswers: true }, log))).winner?.id).toBe('installed-agent-bridge');
    expect(log).toEqual(['wt b', 'bridge']);
  });

  it('lands on the in-page agent at once when nothing answers', async () => {
    const r: Awaited<ReturnType<typeof timed>> = await timed(list({ served: 'none', stored: [STALE], link: LINK }, []));
    expect(r).toMatchObject({ installed: 'silent' });
    expect(r.winner?.id).toBe('in-page-agent');
    expect(r.ms).toBeLessThan(100);
  });

  it('bounds a session that never becomes ready', async () => {
    const r: Awaited<ReturnType<typeof timed>> = await timed(list({ served: 'hangs', stored: [GOOD] }, []));
    expect(r.winner?.id).toBe('in-page-agent');
    expect(r.ms).toBeGreaterThanOrEqual(BOUND_MS);
    expect(r.ms).toBeLessThanOrEqual(2 * BOUND_MS + 10);
  });

  it('a browser without WebTransport skips both WebTransport candidates without dialling', async () => {
    const log: string[] = [];
    expect((await timed(list({ served: GOOD, stored: [GOOD], link: LINK, hasWebTransport: false, bridgeAnswers: true }, log))).winner?.id).toBe('installed-agent-bridge');
    expect(log).toEqual(['bridge']);
  });

  it('never raises the permission prompt unexplained: no dial at all while it reads prompt', async () => {
    const log: string[] = [];
    const r: Awaited<ReturnType<typeof timed>> = await timed(list({ served: GOOD, stored: [GOOD], bridgeAnswers: true, permission: 'prompt' }, log));
    expect(r).toMatchObject({ installed: 'permission-not-asked' });
    expect(r.winner?.id).toBe('in-page-agent');
    expect(log).toEqual([]);
  });

  it('only installed-agent candidates, for the background watch', async () => {
    const run: ReturnType<typeof runCandidates> = runCandidates(list({ served: 'none' }, []), 'loopback');
    await vi.runAllTimersAsync();
    expect(await run).toEqual({ winner: null, installed: 'silent' });
  });
});

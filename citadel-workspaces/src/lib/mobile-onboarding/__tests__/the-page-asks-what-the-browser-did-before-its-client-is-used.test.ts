/**
 * openClientOnThisPage, its transport choice and the wiring of the return, all real. Stand-ins,
 * each something jsdom cannot host: the computer's user agent, the socket the probe opens, and the
 * browser's agent (a Web Worker over OPFS), which here holds an account it worked on last.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTransport, HandoverPort, InPageAgent, InternalServiceRequest, InternalServiceResponse, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { toast } from 'sonner';
import { letGoOfTheInstalledAgent, openClientOnThisPage, pinTransport, stopWatchingForInstalledAgent, type PageClient } from '../resolve-agent-transport';
import { mirrorStatus } from '../mirror-status';
import { agentFacts, readGreetingFacts } from '../../agent-update/agent-facts';
import { transportReadiness } from '../transport-readiness';
import { websocketService } from '../../websocket-service';
import { MIRROR_INSTALLED_AGENT_EVERY_MS } from '../in-page-agent';
import { provideMobileSeam, resetMobileSeamsForTests } from '../lane-seams';
import { BrowserStoreUnreadError, unreadBrowserStore } from '../unread-browser-store';

const toasts: string[] = vi.hoisted((): string[] => []);
// The toast's own rendering is the recovery route's subject; here it is whether it is shown.
vi.mock('@/components/recovery-route/recovery-toast', () => ({ recoveryToast: (_r: unknown, t: { title: string }): void => { toasts.push(t.title); } }));

class AnsweringSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    queueMicrotask((): void => { this.onopen?.(); this.onmessage?.({ data: '{"ServiceConnectionAccepted":{}}' }); });
  }
  close(): void { /* nothing to release */ }
}

const log: string[] = [];
let leaseEndsAtMs: bigint = 1n;
let everUsed: boolean = true;
let refuses: boolean = false;
let unreadable: boolean = false;
let opens: boolean = true;
const lease = (holder: WriterLease['holder']): WriterLease => ({ holder, generation: 4n, expires_at_ms: leaseEndsAtMs });

async function answer(who: string, r: InternalServiceRequest): Promise<InternalServiceResponse> {
  log.push(`${who} ${Object.keys(r)[0]}`);
  if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: lease('InPageAgent'), request_id: null } };
  if ('ExportAccountRecords' in r) return { AccountRecordsExported: { cid: 0n, records: { lease: lease('InPageAgent'), records: [] }, request_id: null } };
  if (refuses) return { HandoverFailure: { cid: 0n, reason: 'Store', message: 'the disk is full', request_id: null } };
  if ('ImportAccountRecords' in r) return { AccountRecordsImported: { cid: 0n, lease: lease('InstalledAgent'), written: [], request_id: null } };
  return { GetSessionsResponse: { cid: 0n, sessions: [], signed_out: [], request_id: null } } as unknown as InternalServiceResponse;
}

const browsersAgent: InPageAgent = {
  createWorker: (): never => { throw new Error('its client is not opened here'); },
  agent: { role: { kind: 'active', lease_ttl_ms: 30_000 }, webrtc: 'none' },
  rtcPageHost: null, networkSignals: { subscribe: (): (() => void) => (): void => undefined }, readyTimeoutMs: 1_000, durable: true,
  // Test policy: any positive values; nothing here runs the worker's liveness check.
  liveness: { quietMs: 1_000, answerMs: 1_000, graceMs: 1_000 },
  everUsed: async (): Promise<boolean> => everUsed,
  startStandby: async (): Promise<StandbyAgent> => {
    if (unreadable) throw new Error('the store does not open');
    return { request: (r: InternalServiceRequest): Promise<InternalServiceResponse> => answer('browser', r), close: (): void => { log.push('standby closed'); } } as unknown as StandbyAgent;
  },
} as unknown as InPageAgent;

const page: PageClient<{ transport: AgentTransport }> = {
  build: (transport: AgentTransport): { transport: AgentTransport } => ({ transport }),
  open: async (c: { transport: AgentTransport }): Promise<void> => {
    if (!opens) throw new Error('the agent went away');
    log.push(`open ${c.transport.kind}`);
    // A socket's first message is the agent's greeting (agent-update/agent-facts.ts).
    agentFacts.set(readGreetingFacts({ types_hash: 'test', takes_page_values: true }));
  },
  close: async (c: { transport: AgentTransport }): Promise<void> => { log.push(`close ${c.transport.kind}`); },
  agent: (): HandoverPort => ({ request: (r: InternalServiceRequest): Promise<InternalServiceResponse> => answer('installed', r) }),
};
const opened = (): Promise<{ mode: string }> => openClientOnThisPage([{ id: 'installed-agent', kind: 'websocket', url: 'ws://127.0.0.1:1/' }], page);

beforeEach((): void => {
  log.length = 0; leaseEndsAtMs = 1n; toasts.length = 0; everUsed = true; refuses = false; unreadable = false; opens = true;
  vi.stubGlobal('WebSocket', AnsweringSocket);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36');
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  provideMobileSeam('inPageAgent', async (): Promise<InPageAgent> => browsersAgent);
});
afterEach((): void => {
  letGoOfTheInstalledAgent(); stopWatchingForInstalledAgent(); pinTransport(null); resetMobileSeamsForTests();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe('a page that finds the installed agent', () => {
  it('has its client only after the browser’s accounts went back, and ends the copy when it stops leading', async () => {
    expect((await opened()).mode).toBe('loopback');
    expect(log.slice(0, 5)).toEqual(['open loopback-websocket', 'browser GetWriterLease', 'browser ExportAccountRecords', 'installed ImportAccountRecords', 'installed GetSessions']);
    letGoOfTheInstalledAgent();
    expect(log.at(-1)).toBe('standby closed');
  });

  it('asks nothing in a browser whose agent was never used, within a handover, or on a socket opened again', async () => {
    everUsed = false;
    await opened();
    everUsed = true;
    pinTransport('loopback');
    await opened();
    pinTransport(null);
    expect(log).toEqual(['open loopback-websocket', 'open loopback-websocket']);
    await opened();
    log.length = 0;
    await opened();
    expect(log.filter((l: string): boolean => l.startsWith('browser GetWriterLease'))).toEqual([]);
  });

  it('goes on copying from the socket the page is on now, after the first one went away', async () => {
    await opened();
    await vi.waitFor((): void => expect(log).toContain('browser ImportAccountRecords'));
    // Stand-in: the service's client is a WASM connection; only which one is asked matters here.
    const next: unknown = { sendDirectToInternalService: async (r: InternalServiceRequest): Promise<void> => { log.push(`next socket ${Object.keys(r)[0]}`); } };
    vi.spyOn(websocketService, 'client', 'get').mockReturnValue(next as WorkspaceClient);
    transportReadiness.ready('loopback');
    transportReadiness.selecting();
    expect(mirrorStatus.get().kind).toBe('idle');
    log.length = 0;
    vi.useFakeTimers();
    transportReadiness.ready('loopback');
    await vi.advanceTimersByTimeAsync(MIRROR_INSTALLED_AGENT_EVERY_MS);
    vi.useRealTimers();
    // The browser's kept sessions go back to the agent first (it may have restarted and lost them),
    // read from the browser's copy; only then is the socket the page is on now copied from.
    expect(log.filter((l: string): boolean => l.endsWith('ExportAccountRecords'))).toEqual(['browser ExportAccountRecords', 'next socket ExportAccountRecords']);
  });

  it('runs the browser’s agent, and says so, where the installed one refuses', async () => {
    refuses = true;
    vi.spyOn(console, 'error').mockImplementation((): void => undefined);
    expect((await opened()).mode).toBe('worker');
    expect(log).toEqual(['open loopback-websocket', 'browser GetWriterLease', 'browser ExportAccountRecords', 'installed ImportAccountRecords', 'standby closed', 'close loopback-websocket', 'open worker']);
    expect(toasts).toEqual(['The Citadel Agent did not take over']);
  });

  it('says once that the browser’s agent goes on from an old copy, and nothing of one brought up to date just now', async () => {
    const said: ReturnType<typeof vi.spyOn> = vi.spyOn(toast, 'warning');
    const goOnInTheBrowser = async (): Promise<void> => {
      pinTransport(null);
      await opened();
      pinTransport('worker');
      expect((await opened()).mode).toBe('worker');
    };
    leaseEndsAtMs = BigInt(Date.now() - 3 * 3_600_000);
    await goOnInTheBrowser();
    await opened();
    expect(said.mock.calls.map((c: unknown[]): unknown => c[0])).toEqual(['The Citadel Agent isn’t running, so Citadel now runs in this browser with a copy of your accounts from 3 hours ago. Newer contacts and messages may be missing.']);
    said.mockClear();
    leaseEndsAtMs = BigInt(Date.now() - 1_000);
    await goOnInTheBrowser();
    expect(said).not.toHaveBeenCalled();
  });

  it('counts the attempts that could not read the browser’s store, and goes on without it once told to', async () => {
    unreadable = true;
    await expect(opened()).rejects.toBeInstanceOf(BrowserStoreUnreadError);
    await expect(opened()).rejects.toBeInstanceOf(BrowserStoreUnreadError);
    expect(unreadBrowserStore.failures()).toBe(2);
    opens = false;
    await expect(opened()).rejects.toThrow('the agent went away');
    expect(unreadBrowserStore.failures()).toBe(0);
    opens = true;
    await expect(opened()).rejects.toBeInstanceOf(BrowserStoreUnreadError);
    log.length = 0;
    unreadBrowserStore.goOnWithoutIt();
    expect((await opened()).mode).toBe('loopback');
    expect(log).toEqual(['open loopback-websocket', 'installed ImportAccountRecords']);
    expect(unreadBrowserStore.failures()).toBe(0);
    await opened();
    expect(unreadBrowserStore.goesOnWithoutIt(), 'a second socket asks nobody again').toBe(true);

    // It opens again: what it has goes back, and the next time it does not, the person is asked anew.
    unreadable = false;
    log.length = 0;
    await opened();
    expect(log).toContain('browser ExportAccountRecords');
    letGoOfTheInstalledAgent();
    unreadable = true;
    await expect(opened()).rejects.toBeInstanceOf(BrowserStoreUnreadError);
  });
});

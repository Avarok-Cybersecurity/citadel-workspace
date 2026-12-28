/**
 * A browser that gave its accounts to an installed agent which copies nothing back never goes on
 * from its old copy by itself: not when that agent restarts, nor on a reload with it away. The page
 * keeps dialling, and the person may choose the copy. An agent that copies back changes nothing.
 *
 * openClientOnThisPage, the choice, the grace and the mirror steps are real. Stand-ins, each something
 * jsdom cannot host: the user agent, the socket the probe opens, the two agents, and IndexedDB.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTransport, HandoverPort, InPageAgent, InternalServiceRequest, InternalServiceResponse, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { toast } from 'sonner';
import type { HashRecordPort } from '@/lib/loopback-wt/hash-store';
import type { AnsweredHerePort, GivenCopyPort } from '@/lib/loopback-wt/idb-hash-store';

interface Disk { given: number | null; answered: boolean }
const disk: Disk = vi.hoisted((): Disk => ({ given: null, answered: false }));
vi.mock('@/lib/loopback-wt/idb-hash-store', () => ({
  indexedDbHashRecord: (): HashRecordPort => ({ read: async (): Promise<unknown> => undefined, write: async (): Promise<void> => undefined }),
  indexedDbAnsweredRecord: (): AnsweredHerePort => ({ read: async (): Promise<boolean> => disk.answered, mark: async (): Promise<void> => { disk.answered = true; } }),
  indexedDbGivenCopyRecord: (): GivenCopyPort => ({
    read: async (): Promise<number | null> => disk.given,
    write: async (ms: number): Promise<void> => { disk.given = ms; },
    clear: async (): Promise<void> => { disk.given = null; },
  }),
}));

import { letGoOfTheInstalledAgent, openClientOnThisPage, pinTransport, stopWatchingForInstalledAgent, type PageClient } from '../resolve-agent-transport';
import { agentFacts, readGreetingFacts } from '../../agent-update/agent-facts';
import { agentMode } from '../agent-mode';
import { transportReadiness } from '../transport-readiness';
import { websocketService } from '../../websocket-service';
import { browserCopyAge, chooseTheBrowser, installedAgentRecovery, InstalledAgentUnreachableError, personChoseTheBrowser, theChoiceIsSpent } from '../installed-agent-recovery';
import { provideMobileSeam, resetMobileSeamsForTests } from '../lane-seams';

const HOUR: number = 3_600_000;
let running: boolean = true;
let lends: boolean = false;
/** Whether the browser's store can note whose the accounts are. */
let notes: boolean = true;
let opens: string[] = [];
/** Whose lease the browser's store names, as its agent writes it. */
let browsers: WriterLease;

class Loopback {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() { queueMicrotask((): void => { if (running) this.onopen?.(); else { this.onerror?.(); this.onclose?.(); } }); }
  close(): void { /* nothing to release */ }
}

const lease = (holder: WriterLease['holder']): WriterLease => ({ holder, generation: 4n, expires_at_ms: BigInt(Date.now() + 30_000) });
const exported = (l: WriterLease): InternalServiceResponse => ({ AccountRecordsExported: { cid: 0n, records: { lease: l, records: [] }, request_id: null } });
const imported = (l: WriterLease): InternalServiceResponse => ({ AccountRecordsImported: { cid: 0n, lease: l, written: [], request_id: null } });

async function installed(r: InternalServiceRequest): Promise<InternalServiceResponse> {
  if ('ExportAccountRecords' in r) return lends ? exported(lease('InstalledAgent')) : { HandoverFailure: { cid: 0n, reason: 'NotAPage', message: 'not on this system', request_id: null, detail: 'NotOnThisSystem' } };
  if ('ImportAccountRecords' in r) return imported(lease('InstalledAgent'));
  return { GetSessionsResponse: { cid: 0n, sessions: [], signed_out: [], request_id: null } } as unknown as InternalServiceResponse;
}

async function standby(r: InternalServiceRequest): Promise<InternalServiceResponse> {
  if ('GetWriterLease' in r) return { WriterLeaseState: { cid: 0n, lease: browsers, request_id: null } };
  if ('ImportAccountRecords' in r) {
    if (!notes) throw new Error('the disk is full');
    if (r.ImportAccountRecords.records.lease) browsers = r.ImportAccountRecords.records.lease;
    return imported(browsers);
  }
  return exported(browsers);
}

const browsersAgent: InPageAgent = {
  createWorker: (): never => { throw new Error('its client is not opened here'); },
  agent: { role: { kind: 'active', lease_ttl_ms: 30_000 }, webrtc: 'none' },
  rtcPageHost: null, networkSignals: { subscribe: (): (() => void) => (): void => undefined }, readyTimeoutMs: 1_000, durable: true,
  liveness: { quietMs: 1_000, answerMs: 1_000, graceMs: 1_000 },
  everUsed: async (): Promise<boolean> => true,
  startStandby: async (): Promise<StandbyAgent> => ({ request: standby, close: (): void => undefined }) as unknown as StandbyAgent,
} as unknown as InPageAgent;

const page: PageClient<{ transport: AgentTransport }> = {
  build: (transport: AgentTransport): { transport: AgentTransport } => ({ transport }),
  open: async (c: { transport: AgentTransport }): Promise<void> => {
    opens.push(c.transport.kind);
    if (c.transport.kind === 'worker') browsers = lease('InPageAgent');
    agentFacts.set(readGreetingFacts({ types_hash: 'test', takes_page_values: true }));
  },
  close: async (): Promise<void> => undefined,
  agent: (): HandoverPort => ({ request: installed }),
};

/** One attempt of the page's, as initialization.ts makes it: up when it opens, waiting out its sleeps. */
async function attempt(): Promise<'loopback' | 'worker' | 'unreachable'> {
  transportReadiness.selecting();
  const outcome: Promise<'loopback' | 'worker' | 'unreachable'> = openClientOnThisPage([{ id: 'installed-agent', kind: 'websocket', url: 'ws://127.0.0.1:1/' }], page).then(
    ({ mode }: { mode: 'loopback' | 'worker' }): 'loopback' | 'worker' => { transportReadiness.ready(mode); agentMode.set(mode); return mode; },
    (error: unknown): 'unreachable' => { if (error instanceof InstalledAgentUnreachableError) return 'unreachable'; throw error; },
  );
  // Past the longest grace and the lease a release waits out.
  await vi.advanceTimersByTimeAsync(60_000);
  return outcome;
}

/** The page goes and comes back: what it held in memory is gone, what is on disk is not. */
function reload(): void {
  letGoOfTheInstalledAgent();
  stopWatchingForInstalledAgent();
  theChoiceIsSpent();
  agentMode.set('undecided');
  installedAgentRecovery.set('none');
  browserCopyAge.set({ kind: 'unknown' });
}

// The page loads it when first needed, which the test's clock would not wait for.
beforeAll(async (): Promise<void> => { await import('../../websocket/return-to-installed-agent-wiring'); await import('../page-watch-signals'); await import('../installed-lease'); });

beforeEach((): void => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  running = true; lends = false; notes = true; opens = []; disk.given = null; disk.answered = false;
  browsers = lease('InPageAgent');
  vi.stubGlobal('WebSocket', Loopback);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36');
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  // Stand-in: the service's client is a WASM connection. The page asks its agent through it from the second mirror on.
  vi.spyOn(websocketService, 'client', 'get').mockReturnValue(null as unknown as WorkspaceClient);
  vi.spyOn(console, 'error').mockImplementation((): void => undefined);
  provideMobileSeam('inPageAgent', async (): Promise<InPageAgent> => browsersAgent);
});
afterEach((): void => { reload(); pinTransport(null); resetMobileSeamsForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('an installed agent that copies nothing back', () => {
  it('restarts, slowly: the page dials it until it answers, runs nothing itself and asks nothing', async () => {
    const said: ReturnType<typeof vi.spyOn> = vi.spyOn(toast, 'warning');
    expect(await attempt()).toBe('loopback');
    expect(disk.given).not.toBeNull();
    running = false;
    for (let i: number = 0; i < 10; i += 1) expect(await attempt()).toBe('unreachable');
    expect(installedAgentRecovery.get()).toBe('waiting');
    running = true;
    expect(await attempt()).toBe('loopback');
    expect(installedAgentRecovery.get()).toBe('none');
    expect(opens).toEqual(['loopback-websocket', 'loopback-websocket']);
    expect(said).not.toHaveBeenCalled();
  });

  it('is away as the page is opened again: likewise, and the copy keeps the date it was given at', async () => {
    await attempt();
    const givenAt: number = disk.given ?? NaN;
    vi.setSystemTime(Date.now() + 2 * HOUR);
    reload();
    await attempt();
    expect(disk.given).toBe(givenAt);
    vi.setSystemTime(Date.now() + HOUR);
    running = false;
    reload();
    expect(await attempt()).toBe('unreachable');
    expect(opens).not.toContain('worker');
    const age: ReturnType<typeof browserCopyAge.get> = browserCopyAge.get();
    expect(age.kind === 'given' && Math.round(age.lapsedAgoMs / HOUR)).toBe(3);
  });

  it('keeps that date too where the browser\u2019s store could not note whose the accounts are', async () => {
    notes = false;
    await attempt();
    const givenAt: number | null = disk.given;
    expect(givenAt).not.toBeNull();
    vi.setSystemTime(Date.now() + 2 * HOUR);
    reload();
    await attempt();
    expect(disk.given).toBe(givenAt);
    running = false;
    reload();
    expect(await attempt()).toBe('unreachable');
  });

  it('is gone for good and the person chooses the copy: the browser goes on, and from then on by itself', async () => {
    await attempt();
    running = false;
    expect(await attempt()).toBe('unreachable');
    chooseTheBrowser();
    expect(await attempt()).toBe('worker');
    expect(disk.given).toBeNull();
    reload();
    expect(await attempt()).toBe('worker');
  });

  it('has the accounts again after that: the choice was for the time before', async () => {
    await attempt();
    running = false;
    await attempt();
    chooseTheBrowser();
    await attempt();
    running = true;
    // The hand-back's own steps have their own tests; here the page simply opens on the agent.
    expect(await attempt()).toBe('loopback');
    expect(personChoseTheBrowser()).toBe(false);
    running = false;
    expect(await attempt()).toBe('unreachable');
  });
});

describe('an installed agent that copies back', () => {
  it('is waited out and gone on without, unasked, as before', async () => {
    lends = true;
    expect(await attempt()).toBe('loopback');
    expect(disk.given).toBeNull();
    running = false;
    expect(await attempt()).toBe('worker');
    reload();
    expect(await attempt()).toBe('worker');
  });

  it('ends what one that did not had left behind', async () => {
    await attempt();
    expect(disk.given).not.toBeNull();
    lends = true;
    reload();
    await attempt();
    expect(disk.given).toBeNull();
    running = false;
    expect(await attempt()).toBe('worker');
  });
});

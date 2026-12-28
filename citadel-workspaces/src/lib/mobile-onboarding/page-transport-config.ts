/**
 * The page's side of the transport choice that reads the browser (SBIO): the config a handover
 * opens on, what the page knows of a desktop agent once none answered, and the client's transport
 * for a chosen config. resolve-agent-transport.ts decides; this gathers.
 */
import type { AgentTransport, AgentTransportConfig } from 'citadel-internal-service-wasm-client';
import { createLoopbackTransport } from 'citadel-internal-service-wasm-client/loopback-transport';
import { createLoopbackWebTransport } from 'citadel-internal-service-wasm-client/webtransport-transport';
import type { AgentEndpoint } from '@/lib/websocket-service/resolve-url';
import { mobileSeam, type InPageAgentSource } from './lane-seams';
import { inPageConfigOf } from './page-candidates';
import { answeredHere, answeredInstalledCandidate, candidatesOf, hasStoredHashes } from './page-loopback';
import { decideWithoutAnInstalledAgent, leaseHolderKnownFrom, type LastStoreWriter, type UnansweredEvidence } from './installed-agent-evidence';
import { agentMode, type AgentMode } from './agent-mode';
import { browserCopyAge, personChoseTheBrowser } from './installed-agent-recovery';
import { BROWSER_COPY_STALE_AFTER_MS, browserCopy, givenBrowserCopy } from './claim-guard';
import { givenCopyHere } from './given-copy';
import type { StoreLease } from './installed-lease';
import type { TransportCandidate } from './transport-candidates';
import type { ReadyTransport } from './transport-readiness';

export async function pinnedConfig(mode: ReadyTransport, endpoints: readonly AgentEndpoint[]): Promise<AgentTransportConfig> {
  if (mode === 'worker') return inPageConfigOf(mobileSeam('inPageAgent'));
  const candidate: TransportCandidate | undefined = answeredInstalledCandidate()
    ?? candidatesOf(endpoints, 'wait-to-be-asked').find((c: TransportCandidate): boolean => c.mode === 'loopback');
  if (candidate === undefined) throw new Error('a handover to the installed agent with no loopback endpoint');
  return candidate.config();
}

/**
 * The store's lease. Where the certificate hashes already decide, it is read only to date the copy,
 * so a store that cannot be read there is said and passed over rather than failing the choice.
 */
async function readStoreLease(source: InPageAgentSource, decided: boolean): Promise<StoreLease> {
  const { storeLeaseOf } = await import('./installed-lease');
  if (!decided) return storeLeaseOf(await source());
  return storeLeaseOf(await source()).catch((error: unknown): StoreLease => {
    console.error('[handover] This browser\u2019s copy of the accounts could not be dated:', error);
    return { holder: 'none', expiresAtMs: null };
  });
}

/** What the evidence is read from (SBIO). */
export interface UnansweredReads {
  personChoseTheBrowser(): boolean;
  /** Until when this browser's copy was current, where it gave the accounts away for good (given-copy.ts); else null. */
  givenAway(): Promise<number | null>;
  answeredHere(): Promise<boolean>;
  storedHashes(): Promise<boolean>;
  /** Whether this build has the in-page agent. */
  readonly inPageAgent: boolean;
  lastReady(): AgentMode;
  /** The store's lease; `decided` where other evidence already decides, so it only dates the copy. */
  storeLease(decided: boolean): Promise<StoreLease>;
  /** Given the lease, to date this browser's copy (claim-guard.ts). */
  dated(lease: StoreLease): void;
  datedAsGiven(currentUntilMs: number): void;
}

export async function unansweredFrom(reads: UnansweredReads): Promise<UnansweredEvidence> {
  if (reads.personChoseTheBrowser()) return 'start-in-page-agent';
  const givenAway: number | null = await reads.givenAway();
  if (givenAway !== null) {
    reads.datedAsGiven(givenAway);
    return 'never-by-itself';
  }
  const answered: boolean = await reads.answeredHere();
  const storedHashes: boolean = await reads.storedHashes();
  const decided: boolean = answered || storedHashes;
  const known: LastStoreWriter | null = reads.inPageAgent ? leaseHolderKnownFrom(reads.lastReady()) : 'none';
  // Read whether or not the evidence already decides: the lease also dates this browser's copy, which
  // the person is warned of before they choose the browser (claim-guard.ts).
  const lease: StoreLease = known !== null
    ? { holder: known, expiresAtMs: null }
    : await reads.storeLease(decided);
  reads.dated(lease);
  return decideWithoutAnInstalledAgent({ answeredHere: answered, storedHashes, leaseHolder: decided ? 'none' : lease.holder, personChoseTheBrowser: false });
}

/** What the page knows of a desktop agent here, read only once none answered (installed-agent-evidence.ts). */
export function pageUnanswered(endpoints: readonly AgentEndpoint[]): () => Promise<UnansweredEvidence> {
  return (): Promise<UnansweredEvidence> => {
    const wt: AgentEndpoint | undefined = endpoints.find((e: AgentEndpoint): boolean => e.kind === 'webtransport');
    const source: InPageAgentSource | null = mobileSeam('inPageAgent');
    return unansweredFrom({
      personChoseTheBrowser,
      givenAway: (): Promise<number | null> => givenCopyHere().currentUntilMs(),
      answeredHere: (): Promise<boolean> => answeredHere().read(),
      storedHashes: async (): Promise<boolean> => wt?.kind === 'webtransport' ? hasStoredHashes(wt.port) : false,
      inPageAgent: source !== null,
      lastReady: (): AgentMode => agentMode.get(),
      storeLease: (decided: boolean): Promise<StoreLease> => source === null
        ? Promise.resolve({ holder: 'none', expiresAtMs: null })
        : readStoreLease(source, decided),
      dated: (lease: StoreLease): void => {
        browserCopyAge.set(browserCopy({ ...lease, nowMs: Date.now(), staleAfterMs: BROWSER_COPY_STALE_AFTER_MS }));
      },
      datedAsGiven: (currentUntilMs: number): void => browserCopyAge.set(givenBrowserCopy(currentUntilMs, Date.now())),
    });
  };
}

/** The client's transport for `config`; the worker's code (and its WebRTC host) loads only when chosen. */
export async function transportFor(config: AgentTransportConfig): Promise<AgentTransport> {
  switch (config.kind) {
    case 'worker':
      return (await import('citadel-internal-service-wasm-client/worker-transport')).createWorkerTransport(config);
    case 'loopback-webtransport':
      return createLoopbackWebTransport(config);
    case 'loopback-websocket':
      return createLoopbackTransport(config.url);
  }
}


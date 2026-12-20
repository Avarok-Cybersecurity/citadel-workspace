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
import { answeredInstalledCandidate, candidatesOf, hasStoredHashes } from './page-loopback';
import { decideWithoutAnInstalledAgent, leaseHolderKnownFrom, type LastStoreWriter, type UnansweredDecision } from './installed-agent-evidence';
import { agentMode } from './agent-mode';
import { browserCopyAge, personChoseTheBrowser } from './installed-agent-recovery';
import { BROWSER_COPY_STALE_AFTER_MS, browserCopy } from './claim-guard';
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

/** What the page knows of a desktop agent here, read only once none answered (installed-agent-evidence.ts). */
export function pageUnanswered(endpoints: readonly AgentEndpoint[]): () => Promise<UnansweredDecision> {
  return async (): Promise<UnansweredDecision> => {
    if (personChoseTheBrowser()) return 'start-in-page-agent';
    const wt: AgentEndpoint | undefined = endpoints.find((e: AgentEndpoint): boolean => e.kind === 'webtransport');
    const storedHashes: boolean = wt?.kind === 'webtransport' ? await hasStoredHashes(wt.port) : false;
    const source: InPageAgentSource | null = mobileSeam('inPageAgent');
    const known: LastStoreWriter | null = source === null ? 'none' : leaseHolderKnownFrom(agentMode.get());
    // Read whether or not the hashes already decide: the lease also dates this browser's copy, which
    // the person is warned of before they choose the browser (claim-guard.ts).
    const lease: StoreLease = known !== null || source === null
      ? { holder: known ?? 'none', expiresAtMs: null }
      : await readStoreLease(source, storedHashes);
    browserCopyAge.set(browserCopy({ ...lease, nowMs: Date.now(), staleAfterMs: BROWSER_COPY_STALE_AFTER_MS }));
    return decideWithoutAnInstalledAgent({ storedHashes, leaseHolder: storedHashes ? 'none' : lease.holder, personChoseTheBrowser: false });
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


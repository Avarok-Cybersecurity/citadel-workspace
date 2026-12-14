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
import { personChoseTheBrowser } from './installed-agent-recovery';
import type { TransportCandidate } from './transport-candidates';
import type { ReadyTransport } from './transport-readiness';

export async function pinnedConfig(mode: ReadyTransport, endpoints: readonly AgentEndpoint[]): Promise<AgentTransportConfig> {
  if (mode === 'worker') return inPageConfigOf(mobileSeam('inPageAgent'));
  const candidate: TransportCandidate | undefined = answeredInstalledCandidate()
    ?? candidatesOf(endpoints, 'wait-to-be-asked').find((c: TransportCandidate): boolean => c.mode === 'loopback');
  if (candidate === undefined) throw new Error('a handover to the installed agent with no loopback endpoint');
  return candidate.config();
}

/** What the page knows of a desktop agent here, read only once none answered (installed-agent-evidence.ts). */
export function pageUnanswered(endpoints: readonly AgentEndpoint[]): () => Promise<UnansweredDecision> {
  return async (): Promise<UnansweredDecision> => {
    if (personChoseTheBrowser()) return 'start-in-page-agent';
    const wt: AgentEndpoint | undefined = endpoints.find((e: AgentEndpoint): boolean => e.kind === 'webtransport');
    const storedHashes: boolean = wt?.kind === 'webtransport' ? await hasStoredHashes(wt.port) : false;
    const source: InPageAgentSource | null = mobileSeam('inPageAgent');
    const leaseHolder: LastStoreWriter = storedHashes || source === null
      ? 'none'
      : leaseHolderKnownFrom(agentMode.get()) ?? await (await import('./installed-lease')).leaseHolderOf(await source());
    return decideWithoutAnInstalledAgent({ storedHashes, leaseHolder, personChoseTheBrowser: false });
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


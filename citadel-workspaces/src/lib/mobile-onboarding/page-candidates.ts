/**
 * This page's transport candidates, in the order they are tried (transport-candidates.ts).
 *
 * From the page's endpoints (resolve-url.ts `resolveAgentEndpoints`):
 *   1. WebTransport to the installed agent with EVERY stored certificate hash, in one attempt;
 *   2. WebTransport with the menu-bar link's hash (`#wt=`), only once every stored hash failed,
 *      so a link can never displace a hash that works;
 *   3. BRIDGE: the old wss address, for agents released before WebTransport;
 *   4. the in-page agent, which always answers.
 * A page on loopback has one WebSocket endpoint (its `/ws` proxy) instead of 1-3.
 *
 * A browser without WebTransport skips 1 and 2 without dialling anything.
 */
import type { AgentTransportConfig, InPageAgent } from 'citadel-internal-service-wasm-client';
import type { AgentEndpoint } from '@/lib/websocket-service/resolve-url';
import type { InPageAgentSource } from './lane-seams';
import { appliesWhileLoopbackIsNotRefused, type CandidateAttempt, type PageCapabilities, type TransportCandidate } from './transport-candidates';

type WtEndpoint = Extract<AgentEndpoint, { kind: 'webtransport' }>;

export interface PageCandidateDeps {
  readonly endpoints: readonly AgentEndpoint[];
  /** One bounded WebSocket dial of `url` (loopback-probe.ts). */
  readonly attemptWebSocket: (url: string) => Promise<CandidateAttempt>;
  /** One bounded WebTransport session pinned to `hashes` (wt-probe.ts). */
  readonly attemptWebTransport: (endpoint: WtEndpoint, hashes: readonly string[]) => Promise<CandidateAttempt>;
  /** The hashes an installed agent announced to this browser (hash-store.ts). */
  readonly storedHashes: (port: number) => Promise<readonly string[]>;
  /** The menu-bar link's hash for `port`, held in memory (wt-link.ts). */
  readonly linkHash: (port: number) => string | null;
  /** Whether this browser has `WebTransport` at all. */
  readonly hasWebTransport: boolean;
  /** The client's WebTransport config, pinned first to `answered` (the hashes that just worked). */
  readonly webTransportConfig: (endpoint: WtEndpoint, answered: readonly string[]) => AgentTransportConfig;
  /** The in-page agent's config; null when this build does not ship it. */
  readonly inPageConfig: (() => Promise<AgentTransportConfig>) | null;
}

/** The in-page agent's config, from this build's provision; there must be one. */
export async function inPageConfigOf(source: InPageAgentSource | null): Promise<AgentTransportConfig> {
  // chooseAgentTransport picks the worker only when provisioned; this is that invariant, checked.
  if (source === null) throw new Error('worker transport chosen without an in-page agent provision');
  const a: InPageAgent = await source();
  return { kind: 'worker', createWorker: a.createWorker, agent: a.agent, readyTimeoutMs: a.readyTimeoutMs, rtcPageHost: a.rtcPageHost, networkSignals: a.networkSignals, liveness: a.liveness };
}

export function webSocketCandidate(endpoint: Extract<AgentEndpoint, { kind: 'websocket' }>, attempt: (url: string) => Promise<CandidateAttempt>): TransportCandidate {
  return {
    id: endpoint.id,
    mode: 'loopback',
    applies: appliesWhileLoopbackIsNotRefused,
    attempt: (): Promise<CandidateAttempt> => attempt(endpoint.url),
    config: async (): Promise<AgentTransportConfig> => ({ kind: 'loopback-websocket', url: endpoint.url }),
  };
}

/** A WebTransport attempt with the hashes `pick` gives; none is no dial. */
function webTransportCandidate(id: string, endpoint: WtEndpoint, deps: PageCandidateDeps, pick: () => Promise<readonly string[]>): TransportCandidate {
  let answered: readonly string[] = [];
  return {
    id,
    mode: 'loopback',
    applies: (caps: PageCapabilities): boolean => deps.hasWebTransport && appliesWhileLoopbackIsNotRefused(caps),
    attempt: async (): Promise<CandidateAttempt> => {
      const hashes: readonly string[] = await pick();
      if (hashes.length === 0) return 'silent';
      const result: CandidateAttempt = await deps.attemptWebTransport(endpoint, hashes);
      if (result === 'answers') answered = hashes;
      return result;
    },
    config: async (): Promise<AgentTransportConfig> => deps.webTransportConfig(endpoint, answered),
  };
}

export function webTransportCandidates(endpoint: WtEndpoint, deps: PageCandidateDeps): readonly TransportCandidate[] {
  return [
    webTransportCandidate('installed-agent-wt-stored', endpoint, deps, (): Promise<readonly string[]> => deps.storedHashes(endpoint.port)),
    webTransportCandidate('installed-agent-wt-link', endpoint, deps, async (): Promise<readonly string[]> => {
      const link: string | null = deps.linkHash(endpoint.port);
      return link === null ? [] : [link];
    }),
  ];
}

export function inPageCandidate(config: () => Promise<AgentTransportConfig>): TransportCandidate {
  return {
    id: 'in-page-agent',
    mode: 'worker',
    applies: (): boolean => true,
    attempt: async (): Promise<CandidateAttempt> => 'answers',
    config,
  };
}

export function pageCandidates(deps: PageCandidateDeps): readonly TransportCandidate[] {
  return [
    ...deps.endpoints.flatMap((e: AgentEndpoint): readonly TransportCandidate[] => (e.kind === 'webtransport' ? webTransportCandidates(e, deps) : [webSocketCandidate(e, deps.attemptWebSocket)])),
    ...(deps.inPageConfig !== null ? [inPageCandidate(deps.inPageConfig)] : []),
  ];
}

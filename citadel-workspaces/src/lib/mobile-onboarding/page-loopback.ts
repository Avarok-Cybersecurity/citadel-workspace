/**
 * This page's dials of the installed agent, read from the browser (SBIO: the decisions are in
 * transport-candidates.ts, page-candidates.ts, wt-probe.ts and loopback-probe.ts). Also remembers
 * which installed-agent candidate answered, so a handover opens where the agent was found, and the
 * page's endpoints, for the dial the agent pill makes (connection/ask-the-installed-agent.ts).
 */
import { traceConnectionChange } from '@/lib/bug-report/connection-trace';
import type { AgentTransportConfig } from 'citadel-internal-service-wasm-client';
import { openBrowserWebTransport, type LoopbackWebTransportConfig } from 'citadel-internal-service-wasm-client/webtransport-transport';
import { pageLoopbackDials } from '@/lib/loopback-permission';
import type { AgentEndpoint } from '@/lib/websocket-service/resolve-url';
import { rememberAnnouncement, storedHashesFor, type HashRecordPort } from '@/lib/loopback-wt/hash-store';
import { indexedDbAnsweredRecord, indexedDbHashRecord, type AnsweredHerePort } from '@/lib/loopback-wt/idb-hash-store';
import { wtLinkHashFor } from '@/lib/loopback-wt/wt-link';
import { mobileSeam, type InPageAgentSource } from './lane-seams';
import { probeLoopbackAgent, promptingFor, type LoopbackProbeDeps, type ProbeSocket } from './loopback-probe';
import { probeWebTransportAgent } from './wt-probe';
import { inPageConfigOf, pageCandidates } from './page-candidates';
import { runCandidates, type CandidateAttempt, type TransportCandidate } from './transport-candidates';
import type { LoopbackProbe } from './transport-choice';
import { agentPresence } from './agent-presence-store';

type WtEndpoint = Extract<AgentEndpoint, { kind: 'webtransport' }>;

/**
 * How long a loopback agent has to answer a probe. An agent on the same machine completes the
 * handshake in milliseconds; this leaves room for one that is starting up, and no more, since the
 * page waits on it before connecting at all. Per candidate: a browser that refuses loopback
 * refuses in about a millisecond and skips the rest (transport-candidates.ts).
 */
export const LOOPBACK_PROBE_TIMEOUT_MS: number = 1_500;

/** How long the client's own WebTransport session may take to become ready, once a probe answered. */
export const WT_SESSION_READY_MS: number = 5_000;

/** The installed-agent candidate that last answered: where a handover (`pinned`) opens. */
let answered: TransportCandidate | null = null;
export function answeredInstalledCandidate(): TransportCandidate | null { return answered; }

/** This page's endpoints, kept for the permission notice's dial (askForTheInstalledAgent). */
let pageEndpoints: readonly AgentEndpoint[] = [];
export function rememberPageEndpoints(endpoints: readonly AgentEndpoint[]): void { pageEndpoints = endpoints; }

export function rememberedPageEndpoints(): readonly AgentEndpoint[] { return pageEndpoints; }

/** This browser's hash record; opened lazily so a phone (no installed agent) never touches it. */
let hashRecord: HashRecordPort | null = null;
function hashes(): HashRecordPort {
  hashRecord ??= indexedDbHashRecord(window.indexedDB);
  return hashRecord;
}

/** Whether an installed agent ever answered on this browser; opened lazily, as the hash record is. */
let answeredRecord: AnsweredHerePort | null = null;
export function answeredHere(): AnsweredHerePort {
  answeredRecord ??= indexedDbAnsweredRecord(window.indexedDB);
  return answeredRecord;
}

/** Whether this browser holds any certificate hash an installed agent announced for `port`. */
export async function hasStoredHashes(port: number): Promise<boolean> {
  return (await storedHashesFor(hashes(), port)).length > 0;
}

function webTransportConfig(endpoint: WtEndpoint, worked: readonly string[]): AgentTransportConfig {
  const config: LoopbackWebTransportConfig = {
    kind: 'loopback-webtransport',
    url: endpoint.url,
    // The stored set (kept current by announcements) and the hashes that just answered: a stale
    // one in the list costs nothing, since only the certificate the agent serves can match.
    hashes: async (): Promise<readonly string[]> => [...new Set([...(await storedHashesFor(hashes(), endpoint.port)), ...worked])],
    open: openBrowserWebTransport,
    onAnnouncement: (announced: readonly string[]): void => {
      rememberAnnouncement(hashes(), endpoint.port, announced, Date.now())
        .catch((e: unknown): void => console.error('Keeping the Citadel agent\'s certificate hashes failed', e));
    },
    readyTimeoutMs: WT_SESSION_READY_MS,
  };
  return config;
}

function pageWsAttempt(whilePrompting: LoopbackProbeDeps['whilePrompting']): (url: string) => Promise<CandidateAttempt> {
  return (url: string): Promise<CandidateAttempt> => probeLoopbackAgent({
    permissions: navigator.permissions,
    url,
    openSocket: (u: string): ProbeSocket => new WebSocket(u),
    timeoutMs: LOOPBACK_PROBE_TIMEOUT_MS,
    dials: pageLoopbackDials,
    whilePrompting,
  });
}

function pageWtAttempt(whilePrompting: LoopbackProbeDeps['whilePrompting']): (endpoint: WtEndpoint, pinned: readonly string[]) => Promise<CandidateAttempt> {
  return (endpoint: WtEndpoint, pinned: readonly string[]): Promise<CandidateAttempt> => probeWebTransportAgent({
    permissions: navigator.permissions,
    url: endpoint.url,
    hashes: pinned,
    open: openBrowserWebTransport,
    timeoutMs: LOOPBACK_PROBE_TIMEOUT_MS,
    dials: pageLoopbackDials,
    whilePrompting,
  });
}

/** `candidate`, telling `onAnswer` when an installed-agent attempt answers. */
export function rememberingAnswers(candidate: TransportCandidate, onAnswer: (c: TransportCandidate) => void): TransportCandidate {
  if (candidate.mode !== 'loopback') return candidate;
  return {
    ...candidate,
    attempt: async (): Promise<CandidateAttempt> => {
      const result: CandidateAttempt = await candidate.attempt();
      if (result === 'answers') onAnswer(candidate);
      return result;
    },
  };
}

/** Records the installed-agent candidate that answers, for a handover to open on, and that one did. */
function remembered(candidate: TransportCandidate): TransportCandidate {
  return rememberingAnswers(candidate, (c: TransportCandidate): void => {
    answered = c;
    answeredHere().mark().catch((e: unknown): void => console.error('Keeping that the Citadel agent answered here failed', e));
  });
}

export function candidatesOf(endpoints: readonly AgentEndpoint[], whilePrompting: LoopbackProbeDeps['whilePrompting']): readonly TransportCandidate[] {
  const source: InPageAgentSource | null = mobileSeam('inPageAgent');
  const prompting: LoopbackProbeDeps['whilePrompting'] = promptingFor(location.host, whilePrompting);
  return pageCandidates({
    endpoints,
    attemptWebSocket: pageWsAttempt(prompting),
    attemptWebTransport: pageWtAttempt(prompting),
    storedHashes: (port: number): Promise<readonly string[]> => storedHashesFor(hashes(), port),
    linkHash: wtLinkHashFor,
    hasWebTransport: typeof (globalThis as { WebTransport?: unknown }).WebTransport === 'function',
    webTransportConfig,
    inPageConfig: source === null ? null : (): Promise<AgentTransportConfig> => inPageConfigOf(source),
  }).map(remembered);
}

/** The installed-agent candidates only, in order. Never raises the prompt unexplained. */
export function pageProbe(endpoints: readonly AgentEndpoint[]): () => Promise<LoopbackProbe> {
  return async (): Promise<LoopbackProbe> => {
    const seen: LoopbackProbe = (await runCandidates(candidatesOf(endpoints, 'wait-to-be-asked'), 'loopback')).installed;
    traceConnectionChange('probe', seen);
    // The watch's answer is what starts a hand-back: the page's presence hears it (agent-presence.ts).
    agentPresence.observe({ kind: 'dialled', result: seen, atMs: Date.now() });
    return seen;
  };
}

/** Dials the agent the page is on once more, beside its open socket (installed-agent-silence.ts). */
export async function dialItAgain(): Promise<LoopbackProbe> {
  return (await runCandidates(candidatesOf(pageEndpoints, 'wait-to-be-asked'), 'loopback')).installed;
}

export function whenInstalledAgentAnswers(): void {
  // Loaded here, not imported: the wiring reaches the page's socket, whose module imports this one.
  void import('../websocket/installed-agent-handover-wiring').then(
    (wiring: typeof import('../websocket/installed-agent-handover-wiring')): Promise<void> => wiring.handOverToTheInstalledAgent(),
  ).catch((e: unknown): void => console.error('Handing over to the installed agent failed to start.', e));
}

/** Dial the installed agent now, raising the browser's prompt where it reads `prompt`. */
export async function dialTheInstalledAgent(): Promise<LoopbackProbe> {
  return (await runCandidates(candidatesOf(pageEndpoints, 'dial'), 'loopback')).installed;
}

/** The permission notice's button on the in-page agent: dial now, and hand over if it answers. */
export async function askForTheInstalledAgent(): Promise<LoopbackProbe> {
  const result: LoopbackProbe = await dialTheInstalledAgent();
  if (result === 'answers') whenInstalledAgentAnswers();
  return result;
}

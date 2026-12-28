/**
 * The ways this page may reach an agent, tried in order; the first that answers is used.
 *
 * Today's order (page-candidates.ts):
 *   1. the installed agent over WebTransport on `https://127.0.0.1:<port>`, pinned by the
 *      certificate hashes this browser stored after an earlier connect (every engine);
 *   2. the same, pinned by the hash in the menu-bar app's `#wt=` link (tried only after 1);
 *   3. BRIDGE: the installed agent over `wss://local.avarok.net:<port>`, for agents released before
 *      WebTransport; removed with the shared certificate;
 *   4. the in-page agent, which always answers: it is the page's own.
 *
 * Adding a route is one module exporting a `TransportCandidate`, and one line in that list.
 *
 * Pure over the candidates it is handed (SBIO): each candidate's `attempt` is its only I/O.
 */
import type { AgentTransportConfig } from 'citadel-internal-service-wasm-client';
import type { LoopbackProbe } from './transport-choice';
import type { ReadyTransport } from './transport-readiness';

export type CandidateAttempt = Exclude<LoopbackProbe, 'not-probed'>;

/**
 * What earlier candidates taught the page. A browser that refuses one loopback dial refuses them
 * all, for the same reason (mixed content, a denied or unasked permission), so later loopback
 * candidates are skipped rather than spent: Safari reaches the in-page agent in one refused dial.
 */
export interface PageCapabilities {
  readonly loopback: 'untried' | 'reachable' | 'refused';
}

export interface TransportCandidate {
  /** Named in logs and tests; never compared to decide anything. */
  readonly id: string;
  /** Which agent it reaches: the installed one (`loopback`) or the page's own (`worker`). */
  readonly mode: ReadyTransport;
  /** Whether it is worth trying, from what earlier candidates learned. */
  applies(caps: PageCapabilities): boolean;
  /** One bounded attempt. */
  attempt(): Promise<CandidateAttempt>;
  /** What the client opens on, once this candidate is chosen. */
  config(): Promise<AgentTransportConfig>;
}

export interface CandidateRun {
  /** The first candidate that answered, or null when none did (no in-page agent in this build). */
  readonly winner: TransportCandidate | null;
  /** Over the installed-agent candidates tried: what transport-choice.ts decides on. */
  readonly installed: CandidateAttempt;
}

const REFUSALS: ReadonlySet<CandidateAttempt> = new Set<CandidateAttempt>(['blocked-by-browser', 'not-allowed-here', 'permission-not-asked']);

/** Every installed-agent candidate is a loopback one today; a future route says otherwise here. */
export function isRefusal(attempt: CandidateAttempt): boolean {
  return REFUSALS.has(attempt);
}

function learned(caps: PageCapabilities, attempt: CandidateAttempt): PageCapabilities {
  if (attempt === 'answers') return { loopback: 'reachable' };
  return isRefusal(attempt) ? { loopback: 'refused' } : caps;
}

/** Try `candidates` in order; `only` restricts it to one kind (the installed-agent watch's look). */
export async function runCandidates(candidates: readonly TransportCandidate[], only: ReadyTransport | 'any'): Promise<CandidateRun> {
  let caps: PageCapabilities = { loopback: 'untried' };
  // The first refusal, the browser's or the agent's, names why; silence is what is left when none refused.
  let installed: CandidateAttempt = 'silent';
  for (const candidate of candidates) {
    if (only !== 'any' && candidate.mode !== only) continue;
    if (!candidate.applies(caps)) continue;
    const attempt: CandidateAttempt = await candidate.attempt();
    if (attempt === 'answers') return { winner: candidate, installed: candidate.mode === 'loopback' ? 'answers' : installed };
    if (candidate.mode === 'loopback' && attempt !== 'silent' && installed === 'silent') installed = attempt;
    caps = learned(caps, attempt);
  }
  return { winner: null, installed };
}

/** The installed-agent candidates apply until the browser has refused loopback once. */
export function appliesWhileLoopbackIsNotRefused(caps: PageCapabilities): boolean {
  return caps.loopback !== 'refused';
}

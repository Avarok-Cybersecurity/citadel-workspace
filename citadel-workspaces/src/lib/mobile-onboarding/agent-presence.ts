/**
 * Where a computer's page stands with its installed (desktop) agent, as that agent comes and goes,
 * and what the transport choice does when it does not answer. Pure: a reducer over what the page
 * observed, and a verdict over the reducer's state and the clock (agent-presence-store.ts keeps the
 * page's; unanswered-grace.ts asks the verdict).
 *
 * The owner's rule (2026-12-22): quitting the desktop agent must not lock a person out of the
 * browser. Where the page knows a desktop agent lives here (installed-agent-evidence.ts) and it
 * stops answering:
 * - silence, the agent not running, is waited out for a short grace (a restart or a blip returns
 *   within it), dialling it again meanwhile; then the in-page agent starts, and the page says so.
 *   Not where that agent copied nothing back (given-copy.ts): the page keeps dialling, and the
 *   browser's old copy is the person's to choose;
 * - a refusal by the browser (a permission denied or still to be asked, loopback not allowed from
 *   this page) is not silence: the agent may be running, and a takeover from it cannot hold
 *   (memory: takeover-bounce-resumed-from), so the person is asked, as before;
 * - when it answers again while the browser runs Citadel, the page hands back to it
 *   (installed-agent-watch.ts, installed-agent-handover.ts).
 * Each outage gets a grace of its own, measured from its first silent dial.
 */
import type { UnansweredEvidence } from './installed-agent-evidence';
import type { LoopbackProbe } from './transport-choice';
import type { ReadyTransport } from './transport-readiness';

export interface PresenceTiming {
  /** At start-up: the agent either runs or does not; this covers one launching with the page. */
  readonly graceAtLoadMs: number;
  /** After the page was on the installed agent: a restart or a network blip returns within it. */
  readonly graceAfterLossMs: number;
  /** How often the installed agent is dialled again while a grace runs. */
  readonly redialEveryMs: number;
}

export const AGENT_PRESENCE_TIMING: PresenceTiming = { graceAtLoadMs: 2_000, graceAfterLossMs: 5_000, redialEveryMs: 1_000 };

/** Why the browser runs Citadel itself. */
export type BrowserWhy =
  /** A desktop agent lives here and stayed silent past the grace: it is not running. */
  | 'installed-not-running'
  /** Nothing says one lives here, or the person chose the browser. */
  | 'no-installed-agent';

export type AgentPresence =
  | { readonly kind: 'unknown' }
  /** It answers, or the page is on it. */
  | { readonly kind: 'installed' }
  /** Silent since `sinceMs`; `afterLoss` when the page had been on it; `gaveUp` once its grace ran out. */
  | { readonly kind: 'installed-silent'; readonly sinceMs: number; readonly afterLoss: boolean; readonly gaveUp: boolean }
  | { readonly kind: 'browser'; readonly why: BrowserWhy }
  /** The browser runs Citadel and the installed agent answered again: the hand-back is under way. */
  | { readonly kind: 'returning'; readonly from: BrowserWhy };

export type Dialled = Exclude<LoopbackProbe, 'not-probed'>;

export type PresenceEvent =
  /** What the installed-agent candidates said, at `atMs`. */
  | { readonly kind: 'dialled'; readonly result: Dialled; readonly atMs: number }
  /** The page's transport is ready. */
  | { readonly kind: 'ready'; readonly mode: ReadyTransport }
  /** The grace ran out with the installed agent silent: the in-page agent starts because of it. */
  | { readonly kind: 'gave-up' };

export const UNKNOWN: AgentPresence = { kind: 'unknown' };

function dialled(p: AgentPresence, result: Dialled, atMs: number): AgentPresence {
  if (result === 'answers') {
    if (p.kind === 'browser') return { kind: 'returning', from: p.why };
    return p.kind === 'returning' ? p : { kind: 'installed' };
  }
  if (p.kind === 'browser') return p;
  // It went away again before the hand-back took: the browser keeps running Citadel.
  if (p.kind === 'returning') return { kind: 'browser', why: p.from };
  if (result !== 'silent') return UNKNOWN;
  if (p.kind === 'installed-silent') return p;
  return { kind: 'installed-silent', sinceMs: atMs, afterLoss: p.kind === 'installed', gaveUp: false };
}

function workerReady(p: AgentPresence): AgentPresence {
  switch (p.kind) {
    case 'browser':
      return p;
    case 'returning':
      return { kind: 'browser', why: p.from };
    case 'installed-silent':
      return { kind: 'browser', why: p.gaveUp ? 'installed-not-running' : 'no-installed-agent' };
    case 'unknown':
    case 'installed':
      return { kind: 'browser', why: 'no-installed-agent' };
  }
}

export function nextPresence(p: AgentPresence, e: PresenceEvent): AgentPresence {
  switch (e.kind) {
    case 'dialled':
      return dialled(p, e.result, e.atMs);
    case 'ready':
      return e.mode === 'loopback' ? { kind: 'installed' } : workerReady(p);
    case 'gave-up':
      return p.kind === 'installed-silent' ? { ...p, gaveUp: true } : p;
  }
}

export type UnansweredVerdict =
  | { readonly kind: 'start-in-page-agent'; readonly afterGrace: boolean }
  | { readonly kind: 'ask-the-person' }
  /** Dial again in `ms`: the grace still runs. */
  | { readonly kind: 'wait'; readonly ms: number };

/**
 * No installed-agent candidate answered (`installed`), and the evidence said `evidence`. `p` must
 * already hold that dial (nextPresence): a silent one without it is a caller's mistake.
 */
export function verdictWhenUnanswered(
  p: AgentPresence, installed: Exclude<Dialled, 'answers'>, evidence: UnansweredEvidence, nowMs: number, t: PresenceTiming,
): UnansweredVerdict {
  if (evidence === 'start-in-page-agent') return { kind: 'start-in-page-agent', afterGrace: false };
  if (installed !== 'silent') return { kind: 'ask-the-person' };
  const goesOn: boolean = evidence !== 'never-by-itself';
  // Already running Citadel itself, for this outage: its own agent is being opened again.
  if (p.kind === 'browser') return goesOn ? { kind: 'start-in-page-agent', afterGrace: false } : { kind: 'ask-the-person' };
  if (p.kind !== 'installed-silent') throw new Error(`a silent installed agent was not recorded before the verdict (presence: ${p.kind})`);
  const left: number = p.sinceMs + (p.afterLoss ? t.graceAfterLossMs : t.graceAtLoadMs) - nowMs;
  if (left <= 0) return goesOn ? { kind: 'start-in-page-agent', afterGrace: true } : { kind: 'ask-the-person' };
  return { kind: 'wait', ms: Math.min(left, t.redialEveryMs) };
}

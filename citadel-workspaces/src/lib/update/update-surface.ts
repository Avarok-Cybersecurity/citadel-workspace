/**
 * The one owner of "is there an update, and what is said about it" (docs/plans/updater/DEEP-DIVE.md).
 *
 * A newer page build (pwa/deploy-notice.ts), a newer agent (agent-update/banner-model.ts), a
 * restart under way and the two sides' wire types disagreeing (agent-update/types-step.ts) are
 * one fact to the person in front of the page: Citadel has an update, or is taking one, or cannot.
 * Each used to decide alone whether to draw a banner, so one update could be said three ways with
 * three buttons. Here they are inputs, and exactly one surface comes out. Pure: the stores, the
 * clock and the reload are the edges' (agent-side.ts, start-update.ts).
 *
 * A person presses at most once for an update: the offer carries every part that is ready, and
 * one press takes them all (run-update.ts).
 */
import type { DeployNoticeReason } from '@/lib/pwa/deploy-notice';
import { updateIsShown, type UpdateProgress } from '@/lib/pwa/update-progress';
import { isNewer } from '@/lib/agent-update/agent-version';

/** A newer agent than the one running, and how it gets here. */
export interface AgentOffer {
  readonly version: string;
  /** What the agent runs now. */
  readonly from: string;
  /** `self`: downloaded and verified, the agent installs it when asked. `download`: an installer to open. */
  readonly install: 'self' | 'download';
  readonly downloadUrl: string;
}

export type Compat = 'unknown' | 'in-step' | 'out-of-step' | 'agent-too-old';

/** What the page knows of the agent's side, as the lazily loaded watcher last wrote it. */
export interface AgentSide {
  /** The running agent's version; null until it has said. */
  readonly version: string | null;
  /** The agent release this site ships with; null where the site does not say. */
  readonly released: string | null;
  readonly offer: AgentOffer | null;
  /** The agent is being replaced right now (restart-flow.ts `restarting`). */
  readonly restarting: boolean;
  readonly compat: Compat;
  /** When the present mismatch was first seen (ms since the epoch); null while there is none. */
  readonly mismatchSince: number | null;
  /** The /agent page shows the agent's update in full, so an agent-only offer is not said above it. */
  readonly onAgentPage: boolean;
}

export const NO_AGENT_SIDE: AgentSide = {
  version: null, released: null, offer: null, restarting: false, compat: 'unknown', mismatchSince: null, onAgentPage: false,
};

export interface SurfaceInput {
  /** A newer page build is out, and how it was found; null when this page is the newest known. */
  readonly page: DeployNoticeReason | null;
  /** The press that is under way, failed or just finished (pwa/update-progress.ts). */
  readonly run: UpdateProgress;
  readonly agent: AgentSide;
  /** The agent version put off with "Later"; null when none was. */
  readonly dismissed: string | null;
  readonly now: number;
  /** How long a mismatch must last, with no newer page to load, before it is said. */
  readonly graceMs: number;
}

export type UpdateSurface =
  | { readonly kind: 'none' }
  /**
   * One press takes `page` and `agent` together. `required`: the two sides disagree until it is
   * taken. `auto`: it is taken without a press as soon as a reload costs nothing (auto-take.ts).
   */
  | { readonly kind: 'offer'; readonly page: DeployNoticeReason | null; readonly agent: AgentOffer | null; readonly required: boolean; readonly auto: boolean }
  /** A newer agent this computer has to install by hand. */
  | { readonly kind: 'agent-download'; readonly version: string; readonly downloadUrl: string }
  /** The press's progress, its failure or its outcome. */
  | { readonly kind: 'running' }
  /**
   * The two sides disagree and nothing newer is there to load. Carries the facts, not the words:
   * the words (compat-words.ts) load with the row that says them, off the landing page's path.
   */
  | { readonly kind: 'incompatible'; readonly facts: IncompatibleFacts };

/** What a lasting mismatch is worded from. */
export interface IncompatibleFacts {
  readonly compat: Compat;
  readonly version: string | null;
  readonly released: string | null;
  readonly offer: AgentOffer | null;
}

const NONE: UpdateSurface = { kind: 'none' };

function selfInstall(agent: AgentSide): AgentOffer | null {
  return agent.offer !== null && agent.offer.install === 'self' ? agent.offer : null;
}

/** The agent is the older side and can bring itself up: its own update is what ends the mismatch. */
function agentCanCatchUp(agent: AgentSide): AgentOffer | null {
  const offer: AgentOffer | null = selfInstall(agent);
  return offer !== null && isNewer(offer.version, offer.from) ? offer : null;
}

function mismatched(agent: AgentSide): boolean {
  return agent.compat === 'out-of-step' || agent.compat === 'agent-too-old';
}

/** The one thing to show. */
export function updateSurface(input: SurfaceInput): UpdateSurface {
  const { page, run, agent } = input;
  if (updateIsShown(run)) return { kind: 'running' };
  // An agent being replaced is not out of step, it is absent: nothing is said until it is back.
  if (agent.restarting) return page === null ? NONE : { kind: 'offer', page, agent: null, required: false, auto: false };
  if (mismatched(agent)) {
    // A newer page is what a mismatch calls for, and it is there: taking it is the fix.
    if (page !== null) return { kind: 'offer', page, agent: selfInstall(agent), required: true, auto: true };
    const catchUp: AgentOffer | null = agentCanCatchUp(agent);
    if (catchUp !== null) return { kind: 'offer', page: null, agent: catchUp, required: true, auto: false };
    const since: number | null = agent.mismatchSince;
    if (since !== null && input.now - since >= input.graceMs) {
      return { kind: 'incompatible', facts: { compat: agent.compat, version: agent.version, released: agent.released, offer: agent.offer } };
    }
    // Within the grace: the page is being looked for (start-update.ts asks the site again).
    return NONE;
  }
  if (page !== null) return { kind: 'offer', page, agent: selfInstall(agent), required: false, auto: false };
  const offer: AgentOffer | null = agent.offer;
  if (offer === null || agent.onAgentPage || input.dismissed === offer.version) return NONE;
  if (offer.install === 'self') return { kind: 'offer', page: null, agent: offer, required: false, auto: false };
  return { kind: 'agent-download', version: offer.version, downloadUrl: offer.downloadUrl };
}

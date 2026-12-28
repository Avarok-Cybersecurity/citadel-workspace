/**
 * What the installed agent the page's socket is on said as it greeted (agent-update/agent-facts.ts),
 * for a handover: which kinds of record it reads, and whether it is shown the accounts first.
 */
import type { PageValuesTaken, ProofSteps } from 'citadel-internal-service-wasm-client';
import { agentFacts, greetedFacts, greetedPageValues, type AgentFacts } from '../agent-update/agent-facts';

/** The greeting is the first thing on a socket, in milliseconds; this leaves room for a busy agent. */
const GREETING_WITHIN_MS: number = 5_000;

const onPageTimer = (run: () => void, ms: number): (() => void) => {
  const id: number = window.setTimeout(run, ms);
  return (): void => window.clearTimeout(id);
};

export const installedPageValues = (): Promise<PageValuesTaken> => greetedPageValues(agentFacts, GREETING_WITHIN_MS, onPageTimer);

export const PAGE_PROOFS: ProofSteps = {
  // Every greeting is read into facts of its own, so they stand for the socket it came on.
  connection: async (): Promise<object | null> => {
    const greeted: AgentFacts = await greetedFacts(agentFacts, GREETING_WITHIN_MS, onPageTimer);
    return greeted.takesAccountProofs === true ? greeted : null;
  },
  notShown: (why: unknown): void => console.warn('The Citadel Agent was not shown which accounts this browser has; it copies back only those it knows of.', why),
};

/**
 * Whether the installed agent the page's socket is on reads the window's values, from its
 * greeting (agent-update/agent-facts.ts), for a handover to carry them or leave them out.
 */
import type { PageValuesTaken } from 'citadel-internal-service-wasm-client';
import { agentFacts, greetedPageValues } from '../agent-update/agent-facts';

/** The greeting is the first thing on a socket, in milliseconds; this leaves room for a busy agent. */
const GREETING_WITHIN_MS: number = 5_000;

export function installedPageValues(): Promise<PageValuesTaken> {
  return greetedPageValues(agentFacts, GREETING_WITHIN_MS, (run: () => void, ms: number): (() => void) => {
    const id: number = window.setTimeout(run, ms);
    return (): void => window.clearTimeout(id);
  });
}

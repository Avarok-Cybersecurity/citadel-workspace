/**
 * A page that opened on the installed agent straight away. The browser's agent may have worked on
 * the accounts since the installed one last did; then they go back first, before the page sends
 * anything: the first thing said would otherwise be lost (citadel-internal-service
 * docs/AGENT-HANDOVER.md, "Coming back").
 *
 * Pure over its steps (SBIO); websocket/return-to-installed-agent-wiring.ts hands in the page's.
 */
import { bringAccountsBack, type BroughtBack, type HandoverPort, type InPageAgent, type StandbyAgent } from 'citadel-internal-service-wasm-client';
import { AgentStoreHeldError } from 'citadel-internal-service-wasm-client/agent-errors';
import { untilSignedIn, type SignInSteps } from './installed-agent-handover';
import { keepMirrored, type InstalledAgentWriter, type MirrorSteps } from './installed-agent-writer';

export interface PageReturnSteps extends MirrorSteps, SignInSteps {
  readonly inPage: InPageAgent;
  /** The installed agent, through the client just opened, which sends nothing else yet. */
  readonly installed: HandoverPort;
  /** The same through the page's client from then on, whichever socket that is: what is mirrored. */
  readonly boundAgent: HandoverPort;
}

/** Whether the browser has anything newer is unknown, so nothing may be sent. */
export class BrowserStoreUnreadError extends Error {
  constructor(readonly failure: unknown) {
    super(`This browser could not read what it last did with your account, so nothing is sent yet: ${failure instanceof Error ? failure.message : String(failure)}`);
    this.name = 'BrowserStoreUnreadError';
  }
}

async function standbyOf(inPage: InPageAgent): Promise<StandbyAgent> {
  return inPage.startStandby().catch((error: unknown): never => {
    // Another tab has the store, and knows what is in it: this one follows it (held-store.ts).
    throw error instanceof AgentStoreHeldError ? error : new BrowserStoreUnreadError(error);
  });
}

/**
 * The installed agent as this page's writer, with all the browser had; `null` where the browser's
 * agent never had an account. Throws what it was refused, with nothing given away for good: the
 * browser still has all of it.
 */
export async function returnThisPage(steps: PageReturnSteps): Promise<InstalledAgentWriter | null> {
  if (!await steps.inPage.everUsed()) return null;
  const standby: StandbyAgent = await standbyOf(steps.inPage);
  try {
    const back: BroughtBack = await bringAccountsBack(standby, steps.installed, BigInt(steps.leaseTtlMs));
    if (back.kind === 'never-here') {
      standby.close('the browser’s agent never had an account');
      return null;
    }
    if (back.kind === 'given-back') await untilSignedIn(steps.installed, back.written, steps);
    return keepMirrored(steps.boundAgent, standby, back.lease, 0, steps);
  } catch (error: unknown) {
    standby.close('the accounts did not go back');
    throw error;
  }
}

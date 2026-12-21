/**
 * A page that opened on the installed agent straight away. The browser's agent may have worked on
 * the accounts since the installed one last did; then they go back first, before the page sends
 * anything: the first thing said would otherwise be lost (citadel-internal-service
 * docs/AGENT-HANDOVER.md, "Coming back").
 *
 * Pure over its steps (SBIO); websocket/return-to-installed-agent-wiring.ts hands in the page's.
 */
import { bringAccountsBack, goOnWithoutTheBrowsers, type BroughtBack, type HandoverPort, type InPageAgent, type PageValuesTaken, type StandbyAgent } from 'citadel-internal-service-wasm-client';
import { AgentStoreHeldError } from 'citadel-internal-service-wasm-client/agent-errors';
import { untilSignedIn, type SignInSteps } from './installed-agent-handover';
import { keepMirrored, type InstalledAgentWriter, type MirrorSteps } from './installed-agent-writer';
import { BrowserStoreUnreadError } from './unread-browser-store';

export interface PageReturnSteps extends MirrorSteps, SignInSteps {
  readonly inPage: InPageAgent;
  /** The installed agent, through the client just opened, which sends nothing else yet. */
  readonly installed: HandoverPort;
  /** The same through the page's client from then on, whichever socket that is: what is mirrored. */
  readonly boundAgent: HandoverPort;
  /** Whether the person chose to go on where the browser's store cannot be read. */
  goesOnWithoutIt(): boolean;
  /** Whether the installed agent reads the window's values, once it has greeted. */
  installedPageValues(): Promise<PageValuesTaken>;
}

async function standbyOf(inPage: InPageAgent): Promise<StandbyAgent> {
  return inPage.startStandby().catch((error: unknown): never => {
    // Another tab has the store, and knows what is in it: this one follows it (held-store.ts).
    throw error instanceof AgentStoreHeldError ? error : new BrowserStoreUnreadError(error);
  });
}

/**
 * The installed agent as this page's writer, with all the browser had. `null` where the browser's
 * agent never had an account, or where the person goes on without it: nothing is copied back to a
 * store that cannot be opened, and a later page that can open it gives back what it has.
 * Throws what it was refused, with nothing given away for good: the browser still has all of it.
 */
export async function returnThisPage(steps: PageReturnSteps): Promise<InstalledAgentWriter | null> {
  if (!await steps.inPage.everUsed()) return null;
  let standby: StandbyAgent;
  try {
    standby = await standbyOf(steps.inPage);
  } catch (error: unknown) {
    if (!(error instanceof BrowserStoreUnreadError) || !steps.goesOnWithoutIt()) throw error;
    await goOnWithoutTheBrowsers(steps.installed, BigInt(steps.leaseTtlMs));
    return null;
  }
  try {
    const back: BroughtBack = await bringAccountsBack(standby, steps.installed, BigInt(steps.leaseTtlMs), (): Promise<PageValuesTaken> => steps.installedPageValues());
    if (back.kind === 'never-here') {
      standby.close('the browser’s agent never had an account');
      return null;
    }
    if (back.kind === 'given-back') await untilSignedIn(steps.installed, back.written, steps);
    // The installed agent was the last writer, so the browser has only its copies; but it may have
    // restarted since, losing the sessions it keeps in memory alone: those go back before any mirror.
    return keepMirrored(steps.boundAgent, standby, back.lease, 0, back.kind === 'given-back' ? 'nothing-owed' : 'owed', steps);
  } catch (error: unknown) {
    standby.close('the accounts did not go back');
    throw error;
  }
}

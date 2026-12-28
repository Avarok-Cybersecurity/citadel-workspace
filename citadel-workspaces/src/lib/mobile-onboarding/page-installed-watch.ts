/**
 * This page's one watch for an installed agent while the browser runs Citadel
 * (installed-agent-watch.ts): started with each client on the in-page agent, and again after a
 * hand-over the agent did not answer to its end.
 */
import type { InstalledAgentWatchConfig } from './installed-agent-watch';
import { pageProbe, rememberedPageEndpoints, whenInstalledAgentAnswers } from './page-loopback';
import type { PageWatchSignals } from './page-watch-signals';
import type { LoopbackProbe } from './transport-choice';

/** The background look for an installed agent: soon after start-up, then every minute at most. */
export const INSTALLED_AGENT_WATCH: InstalledAgentWatchConfig = { firstDelayMs: 5_000, maxDelayMs: 60_000, factor: 2 };

/** After it stopped answering in the middle of a hand-over: it gets a minute to come round. */
const AFTER_AN_UNANSWERED_HANDOVER: InstalledAgentWatchConfig = { firstDelayMs: 60_000, maxDelayMs: 60_000, factor: 2 };

let stopWatching: () => void = (): void => undefined;

/** Only a leader watches: its demotion, or its client closing, ends the watch (websocket/initialization.ts). */
export function stopWatchingForInstalledAgent(): void {
  stopWatching();
  stopWatching = (): void => undefined;
}

export async function watchForItOnThisPage(probe: () => Promise<LoopbackProbe>, config: InstalledAgentWatchConfig): Promise<void> {
  // Loaded only where a watch runs, like the worker's code; read before the swap below, so no
  // await falls between stopping one watch and starting the next.
  const watch: typeof import('./page-watch-signals') = await import('./page-watch-signals');
  const signals: PageWatchSignals = await watch.pageWatchSignals();
  stopWatchingForInstalledAgent();
  stopWatching = watch.watchForInstalledAgent({
    ...signals,
    config,
    probe,
    schedule: (run: () => void, ms: number): (() => void) => { const id: number = window.setTimeout(run, ms); return (): void => window.clearTimeout(id); },
    onFound: (): void => whenInstalledAgentAnswers(),
  });
}

export function watchForItAgain(): Promise<void> {
  return watchForItOnThisPage(pageProbe(rememberedPageEndpoints()), AFTER_AN_UNANSWERED_HANDOVER);
}

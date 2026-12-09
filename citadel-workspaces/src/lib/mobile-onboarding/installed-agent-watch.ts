/**
 * While a computer runs the in-page agent, look quietly for an installed one: probe loopback with
 * a growing wait between tries, and report it once when it answers. What to do then (hand over
 * to it, never running both as the writer) belongs to the caller.
 *
 * Pure over the probe and the clock (SBIO): agent-transport-start.ts hands in the real ones.
 */
import type { LoopbackProbe } from './transport-choice';

export interface InstalledAgentWatchConfig {
  /** The wait before the first background probe. */
  readonly firstDelayMs: number;
  /** The longest wait between probes. */
  readonly maxDelayMs: number;
  /** Each quiet probe multiplies the wait by this, up to the ceiling. */
  readonly factor: number;
}

export interface InstalledAgentWatchDeps {
  readonly config: InstalledAgentWatchConfig;
  readonly probe: () => Promise<LoopbackProbe>;
  /** Runs `run` after `ms`; returns what cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly onFound: () => void;
}

function checked(c: InstalledAgentWatchConfig): InstalledAgentWatchConfig {
  const ok: boolean = Number.isFinite(c.firstDelayMs) && c.firstDelayMs > 0
    && Number.isFinite(c.maxDelayMs) && c.maxDelayMs >= c.firstDelayMs
    && Number.isFinite(c.factor) && c.factor > 1;
  if (!ok) throw new Error(`the installed-agent watch needs 0 < firstDelayMs <= maxDelayMs and factor > 1 (got ${JSON.stringify(c)})`);
  return c;
}

/** Starts the watch; the returned function stops it. */
export function watchForInstalledAgent(deps: InstalledAgentWatchDeps): () => void {
  const config: InstalledAgentWatchConfig = checked(deps.config);
  let stopped: boolean = false;
  let cancel: () => void = (): void => undefined;
  const after = (delayMs: number): void => {
    cancel = deps.schedule((): void => {
      void deps.probe().then((result: LoopbackProbe): void => {
        if (stopped) return;
        if (result === 'answers') {
          stopped = true;
          deps.onFound();
          return;
        }
        after(Math.min(delayMs * config.factor, config.maxDelayMs));
      }, (): void => { if (!stopped) after(Math.min(delayMs * config.factor, config.maxDelayMs)); });
    }, delayMs);
  };
  after(config.firstDelayMs);
  return (): void => { stopped = true; cancel(); };
}

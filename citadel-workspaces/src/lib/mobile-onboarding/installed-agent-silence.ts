/**
 * An installed agent that hangs keeps its socket open, so nothing says that it is gone: the page
 * waits on it for ever. While the page is on it, something is heard at least every mirror; when
 * nothing is, the page asks it, and then dials it afresh, as a page that opens would. An agent
 * that is only busy still completes a handshake. One that answers neither is treated as one that
 * stopped: the socket is given up, and the browser goes on by itself after its usual grace
 * (agent-presence.ts), until the watch finds the agent again (installed-agent-watch.ts).
 *
 * Counted in ticks, not by the clock: a computer that slept, or a page whose timers were held
 * back, ran no ticks either, and the agent gets its whole time from there.
 *
 * Pure over the agent, the dial and the timer (SBIO).
 */
import type { LoopbackProbe } from './transport-choice';

export interface SilenceTiming {
  readonly tickMs: number;
  /** Quiet ticks before the agent is asked for an answer. */
  readonly askAfter: number;
  /** Quiet ticks before it is dialled, at every one from there on. */
  readonly dialAfter: number;
  /** Dials in a row that must stay unanswered. */
  readonly silentDials: number;
}

/** Given up after 25 to 30 seconds. */
export const INSTALLED_AGENT_SILENCE: SilenceTiming = { tickMs: 5_000, askAfter: 1, dialAfter: 4, silentDials: 2 };

export interface SilenceDeps {
  readonly timing: SilenceTiming;
  /** Calls `tick` every `ms`; returns what stops it. */
  every(ms: number, tick: () => void): () => void;
  /** Sends the agent a request whose answer is heard; one that cannot be sent is nothing heard. */
  ask(): void;
  dial(): Promise<LoopbackProbe>;
  lost(): void;
}

export interface SilenceWatch {
  /** Any message of the agent's. */
  heard(): void;
  stop(): void;
}

export function watchForSilence(deps: SilenceDeps): SilenceWatch {
  const { timing } = deps;
  let quiet: number = 0;
  let unanswered: number = 0;
  let dialling: boolean = false;
  let over: boolean = false;

  const stop = (): void => {
    if (over) return;
    over = true;
    cancel();
  };
  const dialled = (result: LoopbackProbe, quietThen: number): void => {
    dialling = false;
    // Heard since, or refused by the browser: that says nothing of the agent.
    if (over || quiet < quietThen || result !== 'silent') {
      unanswered = 0;
      return;
    }
    unanswered += 1;
    if (unanswered < timing.silentDials) return;
    stop();
    deps.lost();
  };
  const tick = (): void => {
    quiet += 1;
    if (quiet === timing.askAfter + 1) deps.ask();
    if (quiet < timing.dialAfter || dialling) return;
    dialling = true;
    const quietThen: number = quiet;
    void deps.dial().then((result: LoopbackProbe): void => dialled(result, quietThen), (): void => dialled('not-probed', quietThen));
  };
  const cancel: () => void = deps.every(timing.tickMs, tick);
  return { heard: (): void => { quiet = 0; unanswered = 0; }, stop };
}

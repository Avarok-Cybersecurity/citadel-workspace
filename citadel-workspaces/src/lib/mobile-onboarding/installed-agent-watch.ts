/**
 * While a computer runs the in-page agent, look quietly for an installed one: probe loopback with
 * a growing wait between tries, and report it once when it answers. What to do then (hand over
 * to it, never running both as the writer) belongs to the caller.
 *
 * The browser announces most of what decides whether a probe can succeed, so the watch listens
 * rather than guesses. Installing or starting an agent is the one thing no event announces; that
 * alone is what the slow backoff is for.
 * - Hidden or offline: no probes. Back in front, or online again: one at once, then the backoff.
 * - Permission `denied`: no probes until it changes.
 * - Permission `prompt`: no new probes (a probe in flight finishes); the change event says what
 *   the person chose.
 * - Turned to `granted`: at once, either a fresh page (a dial waited on the prompt and is stuck)
 *   or a probe, as the shared ledger says (loopback-permission.ts).
 * - No loopback permission in this browser (`ungated`): the backoff alone paces the probes.
 *
 * Pure over the probe, the clock and the signals (SBIO): page-watch-signals.ts reads the real ones.
 */
import type { BooleanSignal } from '@/lib/browser-signals';
import type { LoopbackAccess, LoopbackGrantAction } from '@/lib/loopback-permission';
import type { LoopbackProbe } from './transport-choice';

export interface InstalledAgentWatchConfig {
  /** The wait before the first background probe. */
  readonly firstDelayMs: number;
  /** The longest wait between probes. */
  readonly maxDelayMs: number;
  /** Each quiet probe multiplies the wait by this, up to the ceiling. */
  readonly factor: number;
}

/** The browser's loopback permission, as the watch hears it. */
export type WatchPermission =
  | {
    readonly kind: 'gated';
    read(): Exclude<LoopbackAccess, 'unknown'>;
    /** Calls `listener` after each change; the returned function unsubscribes. */
    subscribe(listener: () => void): () => void;
  }
  /** The browser has no such permission (or no Permissions API): nothing to wait on. */
  | { readonly kind: 'ungated' };

export interface InstalledAgentWatchDeps {
  readonly config: InstalledAgentWatchConfig;
  readonly probe: () => Promise<LoopbackProbe>;
  /** Runs `run` after `ms`; returns what cancels it. */
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly onFound: () => void;
  readonly permission: WatchPermission;
  readonly visible: BooleanSignal;
  readonly online: BooleanSignal;
  /** What a grant calls for: the page's dial ledger decides. */
  readonly actionOnGrant: () => LoopbackGrantAction;
  readonly reload: () => void;
}

function checked(c: InstalledAgentWatchConfig): InstalledAgentWatchConfig {
  const ok: boolean = Number.isFinite(c.firstDelayMs) && c.firstDelayMs > 0
    && Number.isFinite(c.maxDelayMs) && c.maxDelayMs >= c.firstDelayMs
    && Number.isFinite(c.factor) && c.factor > 1;
  if (!ok) throw new Error(`the installed-agent watch needs 0 < firstDelayMs <= maxDelayMs and factor > 1 (got ${JSON.stringify(c)})`);
  return c;
}

const NOTHING = (): void => undefined;

/** Starts the watch; the returned function stops it. */
export function watchForInstalledAgent(deps: InstalledAgentWatchDeps): () => void {
  const config: InstalledAgentWatchConfig = checked(deps.config);
  const access = (): LoopbackAccess => (deps.permission.kind === 'gated' ? deps.permission.read() : 'unknown');
  let stopped: boolean = false;
  let probing: boolean = false;
  let probeOnSettle: boolean = false;
  let delayMs: number = config.firstDelayMs;
  let lastAccess: LoopbackAccess = access();
  let cancelTimer: () => void = NOTHING;
  const unsubscribes: Array<() => void> = [];

  const mayProbe = (): boolean => {
    const a: LoopbackAccess = access();
    return !stopped && deps.visible.read() && deps.online.read() && a !== 'denied' && a !== 'prompt';
  };
  const halt = (): void => { cancelTimer(); cancelTimer = NOTHING; };
  const stop = (): void => {
    stopped = true;
    halt();
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  };
  const arm = (ms: number): void => {
    halt();
    if (probing || !mayProbe()) return;
    cancelTimer = deps.schedule(probeNow, ms);
  };
  const settle = (result: LoopbackProbe | 'threw'): void => {
    probing = false;
    if (stopped) return;
    if (result === 'answers') {
      stop();
      deps.onFound();
      return;
    }
    delayMs = Math.min(delayMs * config.factor, config.maxDelayMs);
    if (probeOnSettle) {
      probeOnSettle = false;
      probeNow();
    } else {
      arm(delayMs);
    }
  };
  function probeNow(): void {
    halt();
    if (probing || !mayProbe()) return;
    probing = true;
    void deps.probe().then(settle, (): void => settle('threw'));
  }

  const onPresenceChange = (): void => {
    if (!mayProbe()) halt();
    else if (!probing) probeNow();
  };
  const onPermissionChange = (): void => {
    const now: LoopbackAccess = access();
    const turnedGranted: boolean = now === 'granted' && lastAccess !== 'granted';
    lastAccess = now;
    if (!turnedGranted) {
      if (!mayProbe()) halt();
      return;
    }
    if (deps.actionOnGrant() === 'reload') {
      stop();
      deps.reload();
    } else if (probing) {
      probeOnSettle = true;
    } else {
      probeNow();
    }
  };

  unsubscribes.push(deps.visible.subscribe(onPresenceChange), deps.online.subscribe(onPresenceChange));
  if (deps.permission.kind === 'gated') unsubscribes.push(deps.permission.subscribe(onPermissionChange));
  arm(config.firstDelayMs);
  return stop;
}

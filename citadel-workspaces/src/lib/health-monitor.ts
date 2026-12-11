import type { WindowTimer } from './page-timer';

export interface ServiceHealth {
  isHealthy: boolean;
  lastCheck: number;
  error?: string;
}

/** Whether this tab can reach the agent, and each change to what that is read from. */
export interface HealthSignals {
  canReach(): boolean;
  /** Calls `onChange` after anything `canReach` reads changes; returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

export interface HealthDeps {
  readonly signals: HealthSignals;
  readonly publish: (health: ServiceHealth) => void;
  readonly now: () => number;
  readonly timer: WindowTimer;
}

/**
 * Whether the local agent is reachable from this tab, published as `service-health`.
 *
 * Re-read whenever something it depends on announces a change (health-signals.ts), not on an
 * interval: everything `canSendRequests` reads announces itself, so a timer only added a delay
 * of up to its period, and a wake-up every period on a tab doing nothing.
 */
export class HealthCheckService {
  private health: ServiceHealth = { isHealthy: false, lastCheck: 0 };
  private stopListening: (() => void) | null = null;

  constructor(private readonly deps: HealthDeps) {}

  private check(): ServiceHealth {
    try {
      // `canSendRequests`, not `isConnected`. The latter asks whether THIS tab
      // owns a WASM client, and a follower tab never does -- one WebSocket per
      // browser, followers proxy through the leader. Probing it here meant
      // every tab but one reported the local agent unreachable, for ever,
      // while everything worked: a red "Can't reach the Citadel agent" banner
      // permanently pinned in the app's own documented multi-tab mode.
      this.health = { isHealthy: this.deps.signals.canReach(), lastCheck: this.deps.now() };
    } catch (error) {
      this.health = {
        isHealthy: false,
        lastCheck: this.deps.now(),
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
    this.deps.publish(this.health);
    return this.health;
  }

  public async checkHealth(): Promise<ServiceHealth> {
    return this.check();
  }

  /** Publish now, then on every change until stopped. */
  public startHealthChecks(): void {
    this.stopHealthChecks();
    this.check();
    this.stopListening = this.deps.signals.subscribe((): void => { this.check(); });
  }

  public stopHealthChecks(): void {
    this.stopListening?.();
    this.stopListening = null;
  }

  /** The last published health, without reading again. */
  public getHealth(): ServiceHealth {
    return this.health;
  }

  /** Resolves on the first change that leaves the agent reachable; rejects when `timeoutMs` passes first. */
  public waitForHealthy(timeoutMs: number): Promise<void> {
    if (this.check().isHealthy) return Promise.resolve();
    return new Promise<void>((resolve: () => void, reject: (error: Error) => void): void => {
      const unsubscribe: () => void = this.deps.signals.subscribe((): void => {
        if (!this.check().isHealthy) return;
        cancel();
        unsubscribe();
        resolve();
      });
      const cancel: () => void = this.deps.timer((): void => {
        unsubscribe();
        reject(new Error(`Service did not become healthy within ${timeoutMs}ms`));
      }, timeoutMs);
    });
  }
}

/**
 * Stand-ins for what the browser announces, flipped by hand.
 *
 * Why fakes and not the real thing: jsdom cannot change `document.visibilityState` or
 * `navigator.onLine` (both read-only and fixed), and it has no Permissions API at all. The code
 * under test takes these as injected signals (SBIO), so a fake that holds a value and calls its
 * listeners on `set` is the whole of the contract; the real adapters are three lines each
 * (browser-signals.ts, page-watch-signals.ts).
 */
import type { BooleanSignal } from '@/lib/browser-signals';

export class FakeSignal implements BooleanSignal {
  private readonly listeners: Set<() => void> = new Set<() => void>();

  constructor(private value: boolean) {}

  read(): boolean { return this.value; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }

  set(next: boolean): void {
    this.value = next;
    for (const listener of [...this.listeners]) listener();
  }

  get listening(): number { return this.listeners.size; }
}

/** A loopback permission as Chrome reports it: a state, and 'change' on each move. */
export class FakePermission {
  readonly kind: 'gated' = 'gated';
  private readonly listeners: Set<() => void> = new Set<() => void>();

  constructor(private state: PermissionState) {}

  read = (): PermissionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  };

  become(next: PermissionState): void {
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}

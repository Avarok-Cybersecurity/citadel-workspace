/**
 * Where an app's session waits while the member's Citadel identity is locked on their agent. The
 * session port holds the app's open here (agent-session-port.ts); the app's place draws the panel
 * that unlocks it (AppIdentityPanel.tsx) and asks again. The app is told nothing of either, and
 * the password never passes through here. Pure: one per mounted app.
 */
import { notifyEach } from '@/lib/notify-listeners';

/** `asking`: the agent is being asked again; what it says decides. */
export type IdentityGateState = 'open' | 'locked' | 'asking';

export class IdentityGate {
  private state: IdentityGateState = 'open';
  private member: bigint | null = null;
  private waiting: ((again: boolean) => void)[] = [];
  private readonly listeners: Set<() => void> = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  };

  readonly snapshot = (): IdentityGateState => this.state;

  /** The account the waiting session is for: an unlock names it. Null until something has waited. */
  account(): bigint | null {
    return this.member;
  }

  /** The agent said `account`'s identity is locked. Settles true when it should be asked again, false when the app is gone. */
  locked(account: bigint): Promise<boolean> {
    this.member = account;
    return new Promise<boolean>((resolve: (again: boolean) => void): void => {
      this.waiting.push(resolve);
      this.set('locked');
    });
  }

  /** The identity may be open now: ask the agent again. Nothing while nobody waits. */
  again(): void {
    if (this.waiting.length === 0) return;
    this.set('asking');
    this.release(true);
  }

  /** The agent answered something else: nothing is locked any more. */
  passed(): void {
    this.set('open');
  }

  /** The app is gone: whoever waits stops waiting. */
  end(): void {
    this.set('open');
    this.release(false);
  }

  private release(again: boolean): void {
    for (const resolve of this.waiting.splice(0)) resolve(again);
  }

  private set(next: IdentityGateState): void {
    if (next === this.state) return;
    this.state = next;
    notifyEach(this.listeners, 'app-identity-gate');
  }
}

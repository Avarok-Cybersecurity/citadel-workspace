/**
 * The service's client handle and initialised flag, which announce each change.
 *
 * Whether this tab can send (`canSendRequests`) is read from these, and they are written from
 * many places (core.ts, initialization.ts, the leader's set-up and teardown). Announcing from the
 * write itself, rather than from each writer, is what lets a reader follow them without polling
 * and without a writer that forgot to say so.
 */
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { notifyEach } from '@/lib/notify-listeners';

export class AnnouncedServiceState {
  private currentClient: WorkspaceClient | null = null;
  private initialised: boolean = false;
  private readonly stateListeners: Set<() => void> = new Set<() => void>();

  get client(): WorkspaceClient | null { return this.currentClient; }
  set client(next: WorkspaceClient | null) {
    if (next === this.currentClient) return;
    this.currentClient = next;
    notifyEach(this.stateListeners, 'websocket-service-state');
  }

  get isInitialized(): boolean { return this.initialised; }
  set isInitialized(next: boolean) {
    if (next === this.initialised) return;
    this.initialised = next;
    notifyEach(this.stateListeners, 'websocket-service-state');
  }

  /** Calls `listener` after the client or the initialised flag changes; returns the unsubscribe. */
  subscribeToState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return (): void => { this.stateListeners.delete(listener); };
  }
}

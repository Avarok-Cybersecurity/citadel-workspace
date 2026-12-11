/**
 * Every tab learns from the leader which conversations this browser still keeps
 * (agent-conversations/kept-history.ts): only the leader moves them, and each tab shows its own.
 * Applied in channel-message-dispatch.ts.
 */
import type { ValueStore } from '../value-store';
import type { KeptHistory } from '../agent-conversations/kept-history';

export interface KeptHistoryRelayDeps {
  store: ValueStore<KeptHistory>;
  isLeader: () => boolean;
  on: (event: string, handler: (payload: unknown) => void) => void;
  /** Tell every other tab. */
  send: (kept: KeptHistory) => void;
}

export function installKeptHistoryRelay(deps: KeptHistoryRelayDeps): void {
  const tell = (): void => { if (deps.isLeader()) deps.send(deps.store.get()); };
  deps.store.subscribe(tell);
  deps.on('instance:registered', tell);
}

/** What a 'kept-history' channel message says, or null for a malformed one. */
export function keptHistoryFromChannel(payload: unknown): KeptHistory | null {
  const { until, conversations } = (payload ?? {}) as { until?: unknown; conversations?: unknown };
  if ((until !== 'agent-updated' && until !== 'retried') || !Array.isArray(conversations)) return null;
  const whole: boolean = conversations.every((c: unknown): boolean => {
    const { cid, peer_cid } = (c ?? {}) as { cid?: unknown; peer_cid?: unknown };
    return typeof cid === 'bigint' && typeof peer_cid === 'bigint';
  });
  return whole ? { until, conversations } : null;
}

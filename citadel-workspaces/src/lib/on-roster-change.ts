import { eventEmitter } from '@/lib/event-emitter';

/** The events after which a person's name may have become known. */
const ROSTER_CHANGED: readonly string[] = ['p2p:peers-updated', 'p2p:peer-registered', 'p2p:peer-names-learned', 'member-names:recorded'];

/** Calls `listener` whenever a person's name may have become known. Returns the unsubscribe. */
export function onRosterChange(listener: () => void): () => void {
  for (const event of ROSTER_CHANGED) eventEmitter.on(event, listener);
  return (): void => { for (const event of ROSTER_CHANGED) eventEmitter.off(event, listener); };
}

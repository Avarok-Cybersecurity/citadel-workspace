import type { MediaRefusal } from 'citadel-internal-service-wasm-client';
/** Named, not "every refusal but pending": a refusal added to the agent is not thereby one of these. */
export type PeerOutdated = Extract<MediaRefusal, 'PeerAgentOutdated' | 'PeerPageOutdated'>;

/**
 * A peer whose Citadel is too old for the two to call each other, by what must be done about it.
 *
 * The refusal itself is the call's failure reason: the sentence needs the person's name, which
 * only the call's panel has. Its own module for the same reason as lost-on-takeover.ts.
 */
const NEEDS: Record<PeerOutdated, (name: string) => string> = {
  PeerAgentOutdated: (name: string): string => `${name}'s Citadel Agent needs an update before you can call each other.`,
  PeerPageOutdated: (name: string): string => `${name} needs to reload Citadel before you can call each other.`,
};

/** Whether `reason` is a refusal no retry can change. */
export function isPeerOutdated(reason: string | null | undefined): reason is PeerOutdated {
  return typeof reason === 'string' && Object.hasOwn(NEEDS, reason);
}

/** What to tell the caller; `name` is null when the call does not know it. */
export function peerOutdatedDetail(reason: PeerOutdated, name: string | null): string {
  return NEEDS[reason](name ?? 'This person');
}

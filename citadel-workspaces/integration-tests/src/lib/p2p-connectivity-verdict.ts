/**
 * Whether peers' P2P links were up before a step that needs them.
 *
 * Specs waited for the link and, on a timeout, printed a warning and carried on. The step
 * that needed the link then failed with a symptom -- a folder the peer never saw, a message
 * that never arrived -- instead of the cause. test:revfs:peer's own wait could never succeed
 * at all: it read `username` off the values of `connectedPeers`, which are per-session Maps,
 * so it timed out on every run, passing runs included, and its warning read as noise.
 */
export interface P2PReadiness {
  readonly user: string;
  readonly peer: string;
  readonly ready: boolean;
}

/** The failure to report, or null when every side's link is up. */
export function p2pNeverConnected(sides: readonly P2PReadiness[]): string | null {
  if (sides.length === 0) throw new Error('p2pNeverConnected was given no side to judge');
  const down: readonly P2PReadiness[] = sides.filter((side: P2PReadiness) => !side.ready);
  if (down.length === 0) return null;
  const links: string = down.map((side: P2PReadiness) => `${side.user} -> ${side.peer}`).join(', ');
  return `P2P never connected: ${links}`;
}

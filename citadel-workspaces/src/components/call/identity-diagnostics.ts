/**
 * The call diagnostics with the tab's identity lines after them: which window, which agent,
 * which connection and media session, and what arrived that was not this call's
 * (lib/call/identity/identity-text.ts).
 *
 * Added to the finished text here, not threaded through the function that writes it: that
 * function is changed by every change to the readout, and a parameter added to it is a conflict
 * with each of them. Peers are named as the text above names them, in the reading's order.
 */
import type { CallHealthReading } from '@/lib/call/call-health';
import type { PeerHealth } from '@/lib/call/call-media-stats';
import { callIdentity } from '@/lib/call/identity/call-identity';
import { agentWords, identityLines } from '@/lib/call/identity/identity-text';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';

export function withCallIdentity(text: string, reading: CallHealthReading | null): string {
  if (reading === null) return text;
  const peers: Array<{ peer: bigint; label: string }> = reading.snapshot.peers.map(
    (p: PeerHealth, index: number): { peer: bigint; label: string } => ({ peer: p.peer, label: `peer ${index + 1}` }),
  );
  return [text, ...identityLines(callIdentity, agentWords(agentMode.get()), peers)].join('\n');
}

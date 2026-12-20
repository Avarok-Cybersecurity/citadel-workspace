/** Reading the connection path an agent reports on PeerConnectSuccess and PeerPathChangedNotification. */
import type { PeerPathReport } from '@/types/ice-servers';
import type { P2pPathReport } from 'citadel-workspace-client-ts';

const PATHS: readonly P2pPathReport[] = ['direct', 'turn', 'server_relay', 'peer_relay'];

/** A relay name is for a chip: an empty or longer one is dropped, not shown cut (the agent caps it at 64). */
function shownName(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : null;
}

/**
 * The `{ path, upgrading }` of a report, or null from an agent that sends no path.
 * An agent that reports a path but not `upgrading` predates background upgrades:
 * its path does not change, so it reads as not upgrading. What a report says of
 * its relay (on a TURN path) and round trip is kept when well formed, dropped otherwise.
 */
export function parsePeerPathReport(value: unknown): PeerPathReport | null {
  if (typeof value !== 'object' || value === null) return null;
  const v: Record<string, unknown> = value as Record<string, unknown>;
  const path: P2pPathReport | undefined = PATHS.find((p: P2pPathReport): boolean => p === v.path);
  if (path === undefined) return null;
  const report: PeerPathReport = { path, upgrading: v.upgrading === true };
  if (path === 'turn') {
    if (v.relayed_both === true) report.relayed_both = true;
    const relay: { label?: unknown; region?: unknown } | null = typeof v.relay === 'object' ? (v.relay as { label?: unknown; region?: unknown } | null) : null;
    const label: string | null = shownName(relay?.label);
    if (label !== null) report.relay = { label, region: shownName(relay?.region) };
  }
  if (path === 'peer_relay' && typeof v.via === 'bigint') report.via = v.via;
  const rtt: unknown = v.rtt_ms;
  if (typeof rtt === 'number' && Number.isInteger(rtt) && rtt >= 0) report.rtt_ms = rtt;
  return report;
}

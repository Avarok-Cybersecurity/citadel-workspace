/**
 * The UDP ports an installed agent may serve WebTransport on: the configured one (the published
 * loopback origin's, LOOPBACK_AGENT_ORIGIN), then the fixed fallbacks it takes when the system
 * refuses that one (a Windows excluded port range, or a port another program holds).
 *
 * The fallbacks are read from the agent's own list (wt-fallback-ports.json, the one source the
 * agent's wt_port.rs and the hosted CSPs read too), never restated here: the page dials only ports
 * its CSP admits, and the CSP admits exactly these.
 */
import FALLBACK_PORTS from '../../../../citadel-workspace-internal-service/wt-fallback-ports.json';

export const WT_FALLBACK_PORTS: readonly number[] = FALLBACK_PORTS;

/** The ports an agent configured for `configured` may listen on, in the order it tries them. */
export function wtPortsFor(configured: number): readonly number[] {
  return [configured, ...WT_FALLBACK_PORTS.filter((p: number): boolean => p !== configured)];
}

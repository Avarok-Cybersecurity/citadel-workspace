/**
 * Which way this page reaches its agent: the installed one on loopback, or the one compiled
 * to WebAssembly and run in a Worker the page owns (citadel-internal-service
 * docs/IN-PAGE-AGENT.md).
 *
 * Pure, and total over its inputs: every combination has a row below and a test. There is no
 * default branch to fall into.
 *
 * - A phone cannot run an installed agent, so it gets the worker when this build ships it, and
 *   a named error when it does not.
 * - A computer always uses the installed agent on loopback (the owner's rule: computers run the
 *   installed agent, phones the in-page one). One that has none installed is shown the download
 *   advice, as before transports existed; it is never switched to the worker.
 */
import type { DeviceProfile } from './device-profile';

/** Whether this build registered the in-page agent's worker (lane-seams.ts). */
export type InPageAgentAvailability = 'provisioned' | 'not-provisioned';

export type TransportChoice =
  | { readonly kind: 'loopback-websocket'; readonly why: 'computer-uses-installed-agent' }
  | { readonly kind: 'worker'; readonly why: 'mobile' }
  | { readonly kind: 'unavailable'; readonly why: 'unknown-platform' | 'in-page-agent-not-provisioned' };

export function chooseAgentTransport(
  profile: DeviceProfile,
  inPageAgent: InPageAgentAvailability,
): TransportChoice {
  switch (profile.kind) {
    case 'unknown':
      return { kind: 'unavailable', why: 'unknown-platform' };
    case 'mobile':
      return inPageAgent === 'provisioned'
        ? { kind: 'worker', why: 'mobile' }
        : { kind: 'unavailable', why: 'in-page-agent-not-provisioned' };
    case 'desktop':
      return { kind: 'loopback-websocket', why: 'computer-uses-installed-agent' };
  }
}

/** Whether this page talks to an installed agent (the only kind with its own updates to offer). */
export function runsInstalledAgent(profile: DeviceProfile): boolean {
  return chooseAgentTransport(profile, 'provisioned').kind === 'loopback-websocket';
}

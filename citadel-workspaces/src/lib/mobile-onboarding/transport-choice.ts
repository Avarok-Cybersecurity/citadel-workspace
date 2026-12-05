/**
 * Which way this page reaches its agent: the installed one on loopback, or the one compiled
 * to WebAssembly and run in a Worker the page owns (citadel-internal-service
 * docs/IN-PAGE-AGENT.md).
 *
 * Pure, and total over its inputs: every combination has a row below and a test. There is no
 * default branch to fall into.
 *
 * - A phone cannot run an installed agent, so it always gets the worker; loopback is never
 *   probed there.
 * - A computer keeps the installed agent when it answers. It gets the worker only when nothing
 *   answers AND this build ships the in-page agent. Without that, it keeps loopback exactly as
 *   before transports existed, and the existing download advice covers a missing agent.
 * - When the browser itself blocks loopback (Chrome's local network permission), the agent may
 *   well be installed: loopback stays, so the permission advice the setup panel gives still
 *   applies.
 */
import type { DeviceProfile } from './device-profile';

/** What the loopback probe learned (loopback-probe.ts). */
export type LoopbackProbe = 'not-probed' | 'answers' | 'silent' | 'blocked-by-browser';

/** Whether this build registered the in-page agent's worker (lane-seams.ts). */
export type InPageAgentAvailability = 'provisioned' | 'not-provisioned';

export type TransportChoice =
  | { readonly kind: 'loopback-websocket'; readonly why: 'agent-answers' | 'browser-blocks-loopback' | 'only-transport-in-this-build' }
  | { readonly kind: 'worker'; readonly why: 'mobile' | 'no-local-agent' }
  | { readonly kind: 'probe-needed' }
  | { readonly kind: 'unavailable'; readonly why: 'unknown-platform' | 'in-page-agent-not-provisioned' };

export function chooseAgentTransport(
  profile: DeviceProfile,
  inPageAgent: InPageAgentAvailability,
  probe: LoopbackProbe,
): TransportChoice {
  switch (profile.kind) {
    case 'unknown':
      return { kind: 'unavailable', why: 'unknown-platform' };
    case 'mobile':
      return inPageAgent === 'provisioned'
        ? { kind: 'worker', why: 'mobile' }
        : { kind: 'unavailable', why: 'in-page-agent-not-provisioned' };
    case 'desktop':
      if (inPageAgent === 'not-provisioned') return { kind: 'loopback-websocket', why: 'only-transport-in-this-build' };
      switch (probe) {
        case 'not-probed':
          return { kind: 'probe-needed' };
        case 'answers':
          return { kind: 'loopback-websocket', why: 'agent-answers' };
        case 'blocked-by-browser':
          return { kind: 'loopback-websocket', why: 'browser-blocks-loopback' };
        case 'silent':
          return { kind: 'worker', why: 'no-local-agent' };
      }
  }
}

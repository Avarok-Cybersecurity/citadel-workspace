/**
 * Which way this page reaches its agent: the installed one on loopback, or the one compiled
 * to WebAssembly and run in a Worker the page owns (citadel-internal-service
 * docs/IN-PAGE-AGENT.md).
 *
 * Pure, and total over its inputs: every combination has a row below and a test. There is no
 * default branch to fall into.
 *
 * The owner's rule: prefer the installed agent, never block on it.
 * - A phone has no installed agent: it gets the worker, never probing, or a named error when
 *   this build does not ship the in-page agent.
 * - A computer probes loopback once (loopback-probe.ts, short and bounded). An agent that answers
 *   is used, after a handover if this browser ran the accounts last (browser-agent-role.ts);
 *   otherwise the in-page agent starts at once, and installed-agent-watch.ts keeps
 *   looking for an installed one to hand over to.
 * - A build without the in-page agent keeps loopback on a computer, unprobed: there is nothing
 *   else to run, and the existing download advice covers a missing agent.
 */
import type { BrowserAgentRole } from './browser-agent-role';
import type { DeviceProfile } from './device-profile';

/** What the loopback probe learned (loopback-probe.ts). */
export type LoopbackProbe = 'not-probed' | 'answers' | 'silent' | 'blocked-by-browser';

/** Whether this build registered the in-page agent's worker (lane-seams.ts). */
export type InPageAgentAvailability = 'provisioned' | 'not-provisioned';

export type TransportChoice =
  | { readonly kind: 'loopback-websocket'; readonly why: 'agent-answers' | 'only-transport-in-this-build' }
  | { readonly kind: 'worker'; readonly why: 'mobile' | 'no-local-agent' | 'loopback-refused' | 'accounts-to-hand-over' }
  | { readonly kind: 'probe-needed' }
  | { readonly kind: 'unavailable'; readonly why: 'unknown-platform' | 'in-page-agent-not-provisioned' };

export function chooseAgentTransport(
  profile: DeviceProfile,
  inPageAgent: InPageAgentAvailability,
  probe: LoopbackProbe,
  role: BrowserAgentRole,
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
          // This browser ran the accounts last: it opens on them, and hands them over at once.
          return role === 'writer'
            ? { kind: 'worker', why: 'accounts-to-hand-over' }
            : { kind: 'loopback-websocket', why: 'agent-answers' };
        case 'silent':
          return { kind: 'worker', why: 'no-local-agent' };
        case 'blocked-by-browser':
          return { kind: 'worker', why: 'loopback-refused' };
      }
  }
}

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
 * - A computer tries its installed-agent candidates once each, in order (transport-candidates.ts:
 *   short and bounded). One that answers is used; otherwise the in-page agent starts at once, and
 *   installed-agent-watch.ts keeps looking for an installed one to hand over to, except where the
 *   browser refuses loopback from this page outright (Safari): there is nothing to watch for.
 * - Where the page knows a desktop agent lives here and none answered, it asks the person rather
 *   than start the in-page agent (installed-agent-evidence.ts).
 * - A build without the in-page agent keeps loopback on a computer, unprobed: there is nothing
 *   else to run, and the existing download advice covers a missing agent.
 */
import type { DeviceProfile } from './device-profile';
import type { UnansweredDecision } from './installed-agent-evidence';

/**
 * What the loopback probe learned (loopback-probe.ts), over every installed-agent candidate it
 * tried (transport-candidates.ts). `not-allowed-here` is the browser refusing loopback from this
 * page before any network (WebKit's mixed-content block); `permission-not-asked` is a prompt not
 * yet raised because the person has not been told why it will appear; `not-yours` is an agent that
 * turned this page away (agent-refusal.ts).
 */
export type LoopbackProbe = 'not-probed' | 'answers' | 'silent' | 'blocked-by-browser' | 'not-allowed-here' | 'permission-not-asked' | 'not-yours';

/** Whether this build registered the in-page agent's worker (lane-seams.ts). */
export type InPageAgentAvailability = 'provisioned' | 'not-provisioned';

export type TransportChoice =
  | { readonly kind: 'loopback'; readonly why: 'agent-answers' | 'only-transport-in-this-build' }
  | { readonly kind: 'worker'; readonly why: 'mobile' | 'no-local-agent' | 'loopback-refused' | 'loopback-not-allowed-here' | 'loopback-permission-not-asked' | 'agent-not-yours' }
  | { readonly kind: 'probe-needed' }
  /** A desktop agent is known on this machine and did not answer: no takeover unasked (installed-agent-evidence.ts). */
  | { readonly kind: 'ask-person'; readonly why: 'installed-agent-unreachable' }
  | { readonly kind: 'unavailable'; readonly why: 'unknown-platform' | 'in-page-agent-not-provisioned' };

export function chooseAgentTransport(
  profile: DeviceProfile,
  inPageAgent: InPageAgentAvailability,
  probe: LoopbackProbe,
  /** What to do when nothing answered; read only on a computer whose candidates did not answer. */
  unanswered: UnansweredDecision,
): TransportChoice {
  switch (profile.kind) {
    case 'unknown':
      return { kind: 'unavailable', why: 'unknown-platform' };
    case 'mobile':
      return inPageAgent === 'provisioned'
        ? { kind: 'worker', why: 'mobile' }
        : { kind: 'unavailable', why: 'in-page-agent-not-provisioned' };
    case 'desktop':
      if (inPageAgent === 'not-provisioned') return { kind: 'loopback', why: 'only-transport-in-this-build' };
      switch (probe) {
        case 'not-probed':
          return { kind: 'probe-needed' };
        case 'answers':
          return { kind: 'loopback', why: 'agent-answers' };
      }
      if (unanswered === 'ask-the-person') return { kind: 'ask-person', why: 'installed-agent-unreachable' };
      switch (probe) {
        case 'silent':
          return { kind: 'worker', why: 'no-local-agent' };
        case 'blocked-by-browser':
          return { kind: 'worker', why: 'loopback-refused' };
        case 'not-allowed-here':
          return { kind: 'worker', why: 'loopback-not-allowed-here' };
        case 'permission-not-asked':
          return { kind: 'worker', why: 'loopback-permission-not-asked' };
        case 'not-yours':
          return { kind: 'worker', why: 'agent-not-yours' };
      }
  }
}

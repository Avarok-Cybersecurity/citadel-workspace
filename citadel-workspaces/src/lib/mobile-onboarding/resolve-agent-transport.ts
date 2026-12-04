/**
 * The transport this page's WASM client is built with: the device decides (transport-choice.ts),
 * this turns the decision into the client's `AgentTransportConfig`.
 *
 * `resolveAgentTransportConfig` is pure over its inputs; the page wrapper below gathers them from
 * the browser (SBIO).
 */
import { createAgentTransport, type AgentTransport, type AgentTransportConfig } from 'citadel-internal-service-wasm-client';
import { detectDeviceProfile, readDeviceSignals, type DeviceProfile } from './device-profile';
import { mobileSeam, type InPageAgentProvision } from './lane-seams';
import { chooseAgentTransport, type TransportChoice } from './transport-choice';

export class AgentTransportUnavailableError extends Error {
  constructor(readonly why: Extract<TransportChoice, { kind: 'unavailable' }>['why']) {
    super(
      why === 'unknown-platform'
        ? 'This browser did not identify itself as a phone, tablet or computer, so Citadel cannot tell how to run its agent here.'
        : 'This device runs the Citadel agent inside the page, and this build does not include it.',
    );
    this.name = 'AgentTransportUnavailableError';
  }
}

export interface ResolveTransportDeps {
  readonly profile: DeviceProfile;
  readonly inPageAgent: InPageAgentProvision | null;
  readonly loopbackUrl: string;
}

export function resolveAgentTransportConfig(deps: ResolveTransportDeps): AgentTransportConfig {
  const p: InPageAgentProvision | null = deps.inPageAgent;
  const choice: TransportChoice = chooseAgentTransport(deps.profile, p === null ? 'not-provisioned' : 'provisioned');
  switch (choice.kind) {
    case 'loopback-websocket':
      return { kind: 'loopback-websocket', url: deps.loopbackUrl };
    case 'worker':
      // chooseAgentTransport picks the worker only when provisioned; this is that invariant, checked.
      if (p === null) throw new Error('worker transport chosen without an in-page agent provision');
      return { kind: 'worker', createWorker: p.createWorker, agent: p.agent, readyTimeoutMs: p.readyTimeoutMs, rtcPageHost: p.rtcPageHost };
    case 'unavailable':
      throw new AgentTransportUnavailableError(choice.why);
  }
}

/** The transport for this page, read from the browser. */
export function agentTransportForThisPage(loopbackUrl: string): AgentTransport {
  return createAgentTransport(resolveAgentTransportConfig({
    profile: detectDeviceProfile(readDeviceSignals(navigator)),
    inPageAgent: mobileSeam('inPageAgent'),
    loopbackUrl,
  }));
}

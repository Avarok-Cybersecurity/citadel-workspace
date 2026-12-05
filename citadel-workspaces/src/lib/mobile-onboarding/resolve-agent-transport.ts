/**
 * The transport this page's WASM client is built with: the device and one loopback probe decide
 * (transport-choice.ts), this turns the decision into the client's `AgentTransportConfig`.
 *
 * `resolveAgentTransportConfig` is pure over its inputs and the probe it is handed; the page
 * wrapper below gathers those from the browser (SBIO), says which it chose and, on a computer
 * running the in-page agent, keeps looking for the installed one.
 */
import { createAgentTransport, type AgentTransport, type AgentTransportConfig } from 'citadel-internal-service-wasm-client';
import { detectDeviceProfile, readDeviceSignals, type DeviceProfile } from './device-profile';
import { mobileSeam, type HandOverToInstalledAgent, type InPageAgentProvision } from './lane-seams';
import { chooseAgentTransport, type LoopbackProbe, type TransportChoice } from './transport-choice';
import { probeLoopbackAgent, type ProbeSocket } from './loopback-probe';
import { watchForInstalledAgent, type InstalledAgentWatchConfig } from './installed-agent-watch';
import { AgentTransportFailedError, transportReadiness, type ReadyTransport } from './transport-readiness';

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

/** Why the leader's transport did not open, typed for transport-readiness. */
export function transportFailureOf(error: unknown): AgentTransportFailedError {
  if (error instanceof AgentTransportUnavailableError) return new AgentTransportFailedError('unavailable', error.message);
  const why: string = error instanceof Error && error.message.trim() !== '' ? error.message : 'The Citadel agent did not start.';
  return new AgentTransportFailedError('did-not-open', why);
}

export interface ResolveTransportDeps {
  readonly profile: DeviceProfile;
  readonly inPageAgent: InPageAgentProvision | null;
  readonly loopbackUrl: string;
  /** Asked only when the choice needs it: a computer that could run either agent. */
  readonly probe: () => Promise<LoopbackProbe>;
}

function configFor(choice: TransportChoice, deps: ResolveTransportDeps): AgentTransportConfig | 'probe-needed' {
  switch (choice.kind) {
    case 'loopback-websocket':
      return { kind: 'loopback-websocket', url: deps.loopbackUrl };
    case 'worker': {
      const p: InPageAgentProvision | null = deps.inPageAgent;
      // chooseAgentTransport picks the worker only when provisioned; this is that invariant, checked.
      if (p === null) throw new Error('worker transport chosen without an in-page agent provision');
      return { kind: 'worker', createWorker: p.createWorker, agent: p.agent, readyTimeoutMs: p.readyTimeoutMs, rtcPageHost: p.rtcPageHost };
    }
    case 'probe-needed':
      return 'probe-needed';
    case 'unavailable':
      throw new AgentTransportUnavailableError(choice.why);
  }
}

export async function resolveAgentTransportConfig(deps: ResolveTransportDeps): Promise<AgentTransportConfig> {
  const availability: 'provisioned' | 'not-provisioned' = deps.inPageAgent === null ? 'not-provisioned' : 'provisioned';
  const first: AgentTransportConfig | 'probe-needed' = configFor(chooseAgentTransport(deps.profile, availability, 'not-probed'), deps);
  if (first !== 'probe-needed') return first;
  const second: AgentTransportConfig | 'probe-needed' = configFor(chooseAgentTransport(deps.profile, availability, await deps.probe()), deps);
  if (second === 'probe-needed') throw new Error('the transport choice asked for a probe after one was given');
  return second;
}

/**
 * How long a loopback agent has to accept the probe's socket. An agent on the same machine
 * completes the handshake in milliseconds; this leaves room for one that is starting up, and no
 * more, since the page waits on it before connecting at all.
 */
const LOOPBACK_PROBE_TIMEOUT_MS: number = 1_500;

/** The background look for an installed agent: soon after start-up, then every minute at most. */
export const INSTALLED_AGENT_WATCH: InstalledAgentWatchConfig = { firstDelayMs: 5_000, maxDelayMs: 60_000, factor: 2 };

function pageProbe(loopbackUrl: string): () => Promise<LoopbackProbe> {
  return () => probeLoopbackAgent({
    permissions: navigator.permissions,
    url: loopbackUrl,
    openSocket: (url: string): ProbeSocket => new WebSocket(url),
    timeoutMs: LOOPBACK_PROBE_TIMEOUT_MS,
  });
}

function whenInstalledAgentAnswers(loopbackUrl: string): void {
  const handOver: HandOverToInstalledAgent | null = mobileSeam('handOverToInstalledAgent');
  if (handOver === null) {
    console.warn('An installed Citadel agent now answers, and this build cannot hand over to it yet; staying on the in-page agent.');
    return;
  }
  // Selecting while it runs: a request made now waits for the agent that will answer it.
  transportReadiness.selecting();
  handOver(loopbackUrl).then(
    (): void => transportReadiness.ready('loopback'),
    (e: unknown): void => {
      console.error('Handing over to the installed agent failed; staying on the in-page agent.', e);
      transportReadiness.ready('worker');
    },
  );
}

export interface ChosenTransport {
  readonly transport: AgentTransport;
  readonly mode: ReadyTransport;
}

/** The transport for this page, read from the browser. */
export async function agentTransportForThisPage(loopbackUrl: string): Promise<ChosenTransport> {
  const profile: DeviceProfile = detectDeviceProfile(readDeviceSignals(navigator));
  const probe: () => Promise<LoopbackProbe> = pageProbe(loopbackUrl);
  const config: AgentTransportConfig = await resolveAgentTransportConfig({ profile, inPageAgent: mobileSeam('inPageAgent'), loopbackUrl, probe });
  const transport: AgentTransport = createAgentTransport(config);
  if (config.kind === 'worker' && profile.kind === 'desktop') {
    watchForInstalledAgent({
      config: INSTALLED_AGENT_WATCH,
      probe,
      schedule: (run: () => void, ms: number): (() => void) => { const id: number = window.setTimeout(run, ms); return (): void => window.clearTimeout(id); },
      onFound: (): void => whenInstalledAgentAnswers(loopbackUrl),
    });
  }
  return { transport, mode: config.kind === 'worker' ? 'worker' : 'loopback' };
}

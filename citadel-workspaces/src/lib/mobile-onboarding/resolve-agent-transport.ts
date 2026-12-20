/**
 * The transport this page's WASM client is built with: the device, then the page's candidates
 * tried in order (transport-candidates.ts, page-candidates.ts), decide (transport-choice.ts); this
 * turns the decision into the client's `AgentTransportConfig`.
 *
 * `resolveAgentTransportConfig` is pure over its inputs and the probe it is handed; the page
 * wrapper below gathers those from the browser (SBIO), says which it chose and, on a computer
 * running the in-page agent, keeps looking for the installed one.
 */
import type { AgentTransport, AgentTransportConfig, HandoverPort, InPageAgent } from 'citadel-internal-service-wasm-client';
import { detectDeviceProfile, readDeviceSignals, type DeviceProfile } from './device-profile';
import { mobileSeam, type InPageAgentSource } from './lane-seams';
import type { Clock, InstalledAgentWriter } from './installed-agent-writer';
import { openAgentClient } from './open-agent-client';
import { chooseAgentTransport, type LoopbackProbe, type TransportChoice } from './transport-choice';
import { runCandidates, type CandidateRun, type TransportCandidate } from './transport-candidates';
import { inPageConfigOf } from './page-candidates';
import { candidatesOf, pageProbe, rememberPageEndpoints, whenInstalledAgentAnswers } from './page-loopback';
import type { UnansweredDecision } from './installed-agent-evidence';
import { AgentRestartingError, installedAgentRecovery, InstalledAgentUnreachableError, recoveryNeeded } from './installed-agent-recovery';
import { agentRestartUnderway } from '@/lib/agent-update/restart-phase';
import { pageUnanswered, pinnedConfig, transportFor } from './page-transport-config';
import type { AgentEndpoint } from '@/lib/websocket-service/resolve-url';
import type { InstalledAgentWatchConfig } from './installed-agent-watch';
import type { PageWatchSignals } from './page-watch-signals';
import { AgentTransportFailedError, type ReadyTransport } from './transport-readiness';
import { unreadBrowserStore } from './unread-browser-store';
import { errorName, traceConnection } from '@/lib/bug-report/connection-trace';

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
  if (error instanceof InstalledAgentUnreachableError) return new AgentTransportFailedError('installed-agent-unreachable', error.message);
  const why: string = error instanceof Error && error.message.trim() !== '' ? error.message : 'The Citadel agent did not start.';
  return new AgentTransportFailedError('did-not-open', why);
}

export interface ResolveTransportDeps {
  readonly profile: DeviceProfile;
  readonly inPageAgent: InPageAgentSource | null;
  /** Every way this page may reach an agent, in order; tried only on a computer that could run either. */
  readonly candidates: readonly TransportCandidate[];
  /** Asked only when a computer's installed-agent candidates did not answer (installed-agent-evidence.ts). */
  readonly unanswered: () => Promise<UnansweredDecision>;
  /** Whether an update this page started is restarting the agent (restart-phase.ts): silence is then expected. */
  readonly agentRestarting: () => boolean;
}

export interface ResolvedTransport {
  readonly config: AgentTransportConfig;
  /** What the installed-agent candidates said; `not-probed` when none was tried. */
  readonly installed: LoopbackProbe;
}


/** The config for `choice`, from the candidate it names: the first loopback one, unprobed, or the winner. */
async function configFor(choice: TransportChoice, deps: ResolveTransportDeps, run: CandidateRun | null): Promise<AgentTransportConfig | 'probe-needed'> {
  switch (choice.kind) {
    case 'loopback': {
      const candidate: TransportCandidate | undefined = run === null ? deps.candidates.find((c: TransportCandidate): boolean => c.mode === 'loopback') : run.winner ?? undefined;
      if (candidate?.mode !== 'loopback') throw new Error(`loopback chosen without a loopback candidate that answered (${candidate?.id ?? 'none'})`);
      return candidate.config();
    }
    case 'worker':
      return inPageConfigOf(deps.inPageAgent);
    case 'probe-needed':
      return 'probe-needed';
    case 'ask-person':
      throw new InstalledAgentUnreachableError(run?.installed ?? 'not-probed');
    case 'unavailable':
      throw new AgentTransportUnavailableError(choice.why);
  }
}

export async function resolveAgentTransportConfig(deps: ResolveTransportDeps): Promise<ResolvedTransport> {
  const availability: 'provisioned' | 'not-provisioned' = deps.inPageAgent === null ? 'not-provisioned' : 'provisioned';
  // Not read before a probe: the choice then never reaches the rows that need it.
  const first: AgentTransportConfig | 'probe-needed' = await configFor(chooseAgentTransport(deps.profile, availability, 'not-probed', 'start-in-page-agent'), deps, null);
  if (first !== 'probe-needed') return { config: first, installed: 'not-probed' };
  const run: CandidateRun = await runCandidates(deps.candidates, 'any');
  // Not a permission still to be asked: that is no restart, and the page names it (recoveryNeeded).
  if (run.installed !== 'answers' && run.installed !== 'permission-not-asked' && deps.agentRestarting()) throw new AgentRestartingError();
  const unanswered: UnansweredDecision = run.installed === 'answers' ? 'start-in-page-agent' : await deps.unanswered();
  const second: AgentTransportConfig | 'probe-needed' = await configFor(chooseAgentTransport(deps.profile, availability, run.installed, unanswered), deps, run);
  if (second === 'probe-needed') throw new Error('the transport choice asked for a probe after one was given');
  return { config: second, installed: run.installed };
}

/** The background look for an installed agent: soon after start-up, then every minute at most. */
export const INSTALLED_AGENT_WATCH: InstalledAgentWatchConfig = { firstDelayMs: 5_000, maxDelayMs: 60_000, factor: 2 };

/**
 * Set by a handover: the transport the page's next client opens on, whatever a probe would say,
 * so the steps of a handover (and its fallback) bind where they mean to. Null: choose as usual.
 */
let pinned: ReadyTransport | null = null;
export function pinTransport(mode: ReadyTransport | null): void { pinned = mode; }

/** The installed agent as writer, after a handover; the in-page agent starts only once it is released. */
let installedWriter: InstalledAgentWriter | null = null;
export function installedAgentIsTheWriter(writer: InstalledAgentWriter): void { installedWriter = writer; }
export function theInstalledWriter(): InstalledAgentWriter | null { return installedWriter; }

/** This tab no longer leads: the tab that does reads the browser's store, and keeps its copy. */
export function letGoOfTheInstalledAgent(): void {
  installedWriter?.letGo();
  installedWriter = null;
}

let stopWatching: () => void = (): void => undefined;

/** Only a leader watches: its demotion, or its client closing, ends the watch (websocket/initialization.ts). */
export function stopWatchingForInstalledAgent(): void {
  stopWatching();
  stopWatching = (): void => undefined;
}

export const PAGE_CLOCK: Clock = {
  now: (): number => Date.now(),
  sleep: (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, ms); }),
};

export interface ChosenTransport {
  readonly transport: AgentTransport;
  readonly mode: ReadyTransport;
}

/** The transport for this page, read from the browser. */
export async function agentTransportForThisPage(endpoints: readonly AgentEndpoint[]): Promise<ChosenTransport> {
  rememberPageEndpoints(endpoints);
  const profile: DeviceProfile = detectDeviceProfile(readDeviceSignals(navigator));
  const probe: () => Promise<LoopbackProbe> = pageProbe(endpoints);
  let resolved: ResolvedTransport;
  try {
    resolved = pinned !== null
      ? { config: await pinnedConfig(pinned, endpoints), installed: 'not-probed' }
      : await resolveAgentTransportConfig({ profile, inPageAgent: mobileSeam('inPageAgent'), candidates: candidatesOf(endpoints, 'wait-to-be-asked'), unanswered: pageUnanswered(endpoints), agentRestarting: agentRestartUnderway });
  } catch (error: unknown) {
    if (error instanceof InstalledAgentUnreachableError) recoveryNeeded(error);
    throw error;
  }
  installedAgentRecovery.set('none');
  const config: AgentTransportConfig = resolved.config;
  traceConnection('transport', pinned !== null ? `${config.kind}:pinned` : config.kind);
  if (config.kind === 'worker' && installedWriter !== null) {
    const writer: InstalledAgentWriter = installedWriter;
    installedWriter = null;
    await writer.release(PAGE_CLOCK);
    traceConnection('lease-released', 'installed-agent');
  }
  const transport: AgentTransport = await transportFor(config);
  // Not where the browser refuses loopback from this page outright (Safari): no agent could be found.
  const watches: boolean = config.kind === 'worker' && profile.kind === 'desktop' && pinned === null && resolved.installed !== 'not-allowed-here';
  // Loaded only where a watch runs, like the worker's code; read before the swap below, so no
  // await falls between stopping one watch and starting the next.
  const watch: typeof import('./page-watch-signals') | null = watches ? await import('./page-watch-signals') : null;
  const signals: PageWatchSignals | null = watch !== null ? await watch.pageWatchSignals() : null;
  // One watch, for the client being opened: an earlier client's would hand over from the wrong one.
  stopWatchingForInstalledAgent();
  if (watch !== null && signals !== null) {
    stopWatching = watch.watchForInstalledAgent({
      ...signals,
      config: INSTALLED_AGENT_WATCH,
      probe,
      schedule: (run: () => void, ms: number): (() => void) => { const id: number = window.setTimeout(run, ms); return (): void => window.clearTimeout(id); },
      onFound: (): void => whenInstalledAgentAnswers(),
    });
  }
  return { transport, mode: config.kind === 'worker' ? 'worker' : 'loopback' };
}

/**
 * What the browser's agent did since the installed one last had the accounts, given to it through
 * the client just opened. Not within a handover (`pinned`), which moves them itself, nor while this
 * page keeps the browser's copy (`installedWriter`), which gives its kept sessions back on re-binding.
 */
async function bringBack(installed: HandoverPort): Promise<'on-the-installed-agent' | 'browser-keeps-them'> {
  const source: InPageAgentSource | null = mobileSeam('inPageAgent');
  if (pinned !== null || installedWriter !== null || source === null) return 'on-the-installed-agent';
  const inPage: InPageAgent = await source();
  if (!await inPage.everUsed()) return 'on-the-installed-agent';
  const { bringBackOnThisPage } = await import('../websocket/return-to-installed-agent-wiring');
  const writer: InstalledAgentWriter | null | 'browser-keeps-them' = await bringBackOnThisPage(inPage, installed);
  traceConnection('bring-back', writer === 'browser-keeps-them' ? 'browser-keeps-them' : 'on-the-installed-agent');
  if (writer === 'browser-keeps-them') {
    // For the rest of this page's life, as after a handover that failed: no second attempt to race.
    pinTransport('worker');
    return writer;
  }
  installedWriter = writer;
  return 'on-the-installed-agent';
}

/** A client of this page's, over whichever transport is chosen for it. */
export interface PageClient<C> {
  build(transport: AgentTransport): C;
  open(client: C): Promise<void>;
  close(client: C): Promise<void>;
  /** The agent `client` is open on, asked directly. */
  agent(client: C): HandoverPort;
}

/** The page's client, built on the transport chosen here and opened; a held lease is waited out. */
export async function openClientOnThisPage<C>(endpoints: readonly AgentEndpoint[], page: PageClient<C>): Promise<{ client: C; mode: ReadyTransport }> {
  const opened: Promise<{ client: C; mode: ReadyTransport }> = openAgentClient<C>({
    choose: async (): Promise<{ client: C; mode: ReadyTransport }> => {
      const chosen: ChosenTransport = await agentTransportForThisPage(endpoints);
      return { client: page.build(chosen.transport), mode: chosen.mode };
    },
    open: async (client: C): Promise<void> => {
      try {
        await page.open(client);
      } catch (error: unknown) {
        traceConnection('open-refused', errorName(error));
        throw error;
      }
    },
    close: (client: C): Promise<void> => page.close(client),
    bringBack: (client: C): Promise<'on-the-installed-agent' | 'browser-keeps-them'> => bringBack(page.agent(client)),
    probe: pageProbe(endpoints),
    inPage: (): Promise<InPageAgent> => {
      const source: InPageAgentSource | null = mobileSeam('inPageAgent');
      // A lease refusal comes only from the in-page agent, so a build without one never gets here.
      if (source === null) throw new Error('the in-page agent was refused a lease this build does not ship it for');
      return source();
    },
    clock: PAGE_CLOCK,
  });
  opened.then(({ mode }: { mode: ReadyTransport }): void => {
    traceConnection('client-open', mode);
    if (mode === 'worker' || installedWriter !== null) unreadBrowserStore.storeOpened();
    unreadBrowserStore.attemptEnded(null);
  }, (error: unknown): void => {
    traceConnection('client-open', `failed:${errorName(error)}`);
    unreadBrowserStore.attemptEnded(error);
  });
  return opened;
}

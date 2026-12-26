/**
 * The in-page agent this page runs in a Web Worker when no installed agent answers: its settings,
 * defined once, here, for `createInPageAgent`. Every field is explicit (the agent refuses a config
 * with one missing), and none of them is the server: the agent dials the address the sign-in or
 * registration names, which on a phone comes from the invite.
 *
 * Pure: the browser objects (the worker, RTCPeerConnection, MessageChannel, the storage surfaces, the network signals)
 * are handed in by provide-in-page-agent.ts, which registers the agent with onboarding's seam.
 */
import type { InPageAgent, InPageAgentSettings } from 'citadel-internal-service-wasm-client';
import { AGENT_DIRECT_PATH, AGENT_STUN_SERVERS } from '@/lib/agent-download';
import type { InPageAgentSource } from './lane-seams';

const HOST_PORT: RegExp = /^[^\s:,]+:\d{1,5}$/;

/** The agent takes exactly three STUN servers (it classifies its NAT by comparing their answers). */
export function stunTriple(list: string): [string, string, string] {
  const servers: string[] = list.split(',').map((s: string): string => s.trim());
  const [a, b, c] = servers;
  if (servers.length !== 3 || a === undefined || b === undefined || c === undefined || !servers.every((s: string): boolean => HOST_PORT.test(s))) {
    throw new Error(`the in-page agent needs exactly three host:port STUN servers, not '${list}'`);
  }
  return [a, b, c];
}

type DirectPath = InPageAgentSettings['directPathPolicy'];
const DIRECT_PATH_KEYS: readonly string[] = ['probe_interval_ms', 'probe_timeout_ms', 'ack_timeout_ms'];

/** The installed agent's `--direct-path` text (`key=ms,…`), as the in-page agent's policy. */
export function directPathPolicy(text: string): DirectPath {
  const pairs: string[][] = text.split(',').map((pair: string): string[] => pair.split('='));
  const seen: Map<string, number> = new Map(pairs.map(([k, v]): [string, number] => [k ?? '', /^\d+$/.test(v ?? '') ? Number(v) : Number.NaN]));
  const [interval, timeout, ack] = DIRECT_PATH_KEYS.map((k: string): number | undefined => seen.get(k));
  if (pairs.length !== DIRECT_PATH_KEYS.length || seen.size !== DIRECT_PATH_KEYS.length
    || interval === undefined || timeout === undefined || ack === undefined || [interval, timeout, ack].some(Number.isNaN)) {
    throw new Error(`the in-page agent needs a direct-path policy of ${DIRECT_PATH_KEYS.join(', ')} in whole ms, not '${text}'`);
  }
  return { probeIntervalMs: interval, probeTimeoutMs: timeout, ackTimeoutMs: ack };
}

/** What every page side decides at run time: the browser's objects, and the page's deployment. */
type FromThePage = 'createWorker' | 'rtcPageHost' | 'browser' | 'networkSignals' | 'tenantHostSuffix';

/** What only this build decides; the browser objects come from `InPageAgentBrowser`. */
export const IN_PAGE_AGENT: Omit<InPageAgentSettings, FromThePage> = {
  // One store per origin: the OPFS directory or IndexedDB database the agent keeps accounts in.
  storeName: 'citadel-agent',
  // A browser with neither store still signs in; it forgets the account at reload, as before.
  withoutDurableStore: 'run_in_memory',
  // The installed agent's list, so a phone and a computer see the same NAT answers.
  stunServers: stunTriple(AGENT_STUN_SERVERS),
  // The browser verifies every wss:// certificate; anything less is a loopback test server.
  serverCertificate: 'required',
  // The worker downloads and compiles the whole agent (several MB) before it reports ready; on a
  // phone's mobile connection that is tens of seconds, and the page shows it is loading meanwhile.
  readyTimeoutMs: 60_000,
  // Asked after ten seconds of silence, and whenever the page is shown again: a phone can stop a
  // background page's worker for good. Replacing one costs about a second, and eight for an answer
  // is well above a phone's password hash, the longest the agent's thread is busy at once.
  liveness: { quietMs: 10_000, answerMs: 8_000, graceMs: 2_000 },
  // How long a writer's lease outlives its last renewal: after the installed agent dies, the
  // browser continues once this has passed.
  leaseTtlMs: 30_000,
  // The installed agent's policy too: when a direct route carries traffic, and when it is dropped.
  directPathPolicy: directPathPolicy(AGENT_DIRECT_PATH),
};

/**
 * How often the installed agent's records go into the browser's standby, renewing its lease: a
 * third of the lease, so two mirrors can fail before the lease lapses under a live agent.
 */
export const MIRROR_INSTALLED_AGENT_EVERY_MS: number = IN_PAGE_AGENT.leaseTtlMs / 3;

/**
 * The browser's objects, and `tenantHostSuffix`: `.<the page's tenant domain>` (page-meta.ts), the
 * one-label hosts the agent dials as hosted workspaces. The page's, not the build's: staging and
 * production serve the same bundle.
 */
export type InPageAgentBrowser = Pick<InPageAgentSettings, FromThePage>;

export function inPageAgentSettings(browser: InPageAgentBrowser): InPageAgentSettings {
  return { ...IN_PAGE_AGENT, ...browser };
}

/** The seam's source: the agent made on first ask, and that same agent after. */
export function inPageAgentSource(create: () => Promise<InPageAgent>): InPageAgentSource {
  let made: Promise<InPageAgent> | null = null;
  return (): Promise<InPageAgent> => {
    // A failed probe is asked again next time, rather than replayed for the page's life.
    made ??= create().catch((error: unknown): never => { made = null; throw error; });
    return made;
  };
}

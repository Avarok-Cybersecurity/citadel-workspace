/**
 * The in-page agent a phone runs in a Web Worker: its settings, defined once, here. Every field
 * is explicit (the agent refuses a config with one missing), and none of them is the server: the
 * agent dials the address the sign-in or registration names, which on a phone comes from the
 * invite.
 *
 * Pure: the browser objects (the worker, RTCPeerConnection, MessageChannel) are handed in by
 * provide-in-page-agent.ts, which registers the result with onboarding's seam at start-up.
 */
import type { InPageAgentConfig, WorkerLike } from 'citadel-internal-service-wasm-client';
import { AGENT_DIRECT_PATH, AGENT_STUN_SERVERS } from '@/lib/agent-download';
import type { InPageAgentProvision, RtcPageHost } from './lane-seams';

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

type DirectPath = InPageAgentConfig['direct_path'];
const DIRECT_PATH_KEYS: readonly (keyof DirectPath)[] = ['probe_interval_ms', 'probe_timeout_ms', 'ack_timeout_ms'];

/** The installed agent's `--direct-path` text (`key=ms,…`), as the in-page agent's object. */
export function directPathPolicy(text: string): DirectPath {
  const pairs: string[][] = text.split(',').map((pair: string): string[] => pair.split('='));
  const seen: Map<string, number> = new Map(pairs.map(([k, v]): [string, number] => [k ?? '', /^\d+$/.test(v ?? '') ? Number(v) : Number.NaN]));
  const [interval, timeout, ack] = DIRECT_PATH_KEYS.map((k: keyof DirectPath): number | undefined => seen.get(k));
  if (pairs.length !== DIRECT_PATH_KEYS.length || seen.size !== DIRECT_PATH_KEYS.length
    || interval === undefined || timeout === undefined || ack === undefined || [interval, timeout, ack].some(Number.isNaN)) {
    throw new Error(`the in-page agent needs a direct-path policy of ${DIRECT_PATH_KEYS.join(', ')} in whole ms, not '${text}'`);
  }
  return { probe_interval_ms: interval, probe_timeout_ms: timeout, ack_timeout_ms: ack };
}

export const IN_PAGE_AGENT: { readonly config: InPageAgentConfig; readonly readyTimeoutMs: number } = {
  config: {
    // The installed agent's list, so a phone and a computer see the same NAT answers.
    stun_servers: stunTriple(AGENT_STUN_SERVERS),
    // The only store ported to the worker so far: a phone keeps its account for the page's life.
    backend: 'in_memory',
    // The browser verifies every wss:// certificate; anything less is a loopback test server.
    server_certificate: 'required',
    // A worker has no RTCPeerConnection, so the page holds them; 'none' would relay every peer.
    webrtc: 'page_host',
    // The installed agent's policy too: when a direct route carries traffic, and when it is dropped.
    direct_path: directPathPolicy(AGENT_DIRECT_PATH),
  },
  // The worker downloads and compiles the whole agent (several MB) before it reports ready; on a
  // phone's mobile connection that is tens of seconds, and the page shows it is loading meanwhile.
  readyTimeoutMs: 60_000,
};

export interface InPageAgentBrowser {
  readonly createWorker: () => WorkerLike;
  readonly rtcPageHost: NonNullable<RtcPageHost>;
}

export function inPageAgentProvision(browser: InPageAgentBrowser): InPageAgentProvision {
  return {
    createWorker: browser.createWorker,
    agent: IN_PAGE_AGENT.config,
    readyTimeoutMs: IN_PAGE_AGENT.readyTimeoutMs,
    rtcPageHost: browser.rtcPageHost,
  };
}

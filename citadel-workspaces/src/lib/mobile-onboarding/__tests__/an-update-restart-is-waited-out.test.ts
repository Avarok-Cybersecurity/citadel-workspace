/**
 * While a "Restart to update" this page started is under way (restart-phase.ts), the installed
 * agent not answering is the update, not a lost agent. The transport choice then waits it out with
 * AgentRestartingError: no menu-bar instruction (InstalledAgentUnreachableError), no takeover by
 * the in-page agent. Once the restart has ended, a silent agent is treated as before. Chrome's
 * permission reading `prompt` is not the restart either: it keeps its own error, which names it.
 */
import { describe, it, expect } from 'vitest';
import { resolveAgentTransportConfig, type ResolveTransportDeps } from '../resolve-agent-transport';
import { pageCandidates, inPageConfigOf } from '../page-candidates';
import type { CandidateAttempt, TransportCandidate } from '../transport-candidates';
import type { AgentTransportConfig, InPageAgent } from 'citadel-internal-service-wasm-client';
import type { UnansweredDecision } from '../installed-agent-evidence';
import type { InPageAgentSource } from '../lane-seams';
import { AgentRestartingError, InstalledAgentUnreachableError } from '../installed-agent-recovery';
import { graceUnderTest } from './grace-under-test';

// Resolution only hands the in-page agent's fields through; none of them is called.
const inPage: InPageAgent = {
  createWorker: () => { throw new Error('not constructed by resolution'); },
  agent: {
    stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1_000,
    role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none',
    direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 }, tenant_host_suffix: '.work.avarok.net',
  },
  rtcPageHost: null,
  networkSignals: { subscribe: (): (() => void) => (): void => undefined },
  liveness: { quietMs: 1, answerMs: 2, graceMs: 3 },
  readyTimeoutMs: 5_000,
  durable: false,
  everUsed: () => { throw new Error('the store is not read in resolution'); },
  startStandby: () => { throw new Error('no standby in resolution'); },
};
const provision: InPageAgentSource = async (): Promise<InPageAgent> => inPage;

/** The page's real candidates over one loopback endpoint, every dial answered with `result`. */
function candidatesAnswering(result: CandidateAttempt): readonly TransportCandidate[] {
  return pageCandidates({
    endpoints: [{ id: 'installed-agent', kind: 'websocket', url: 'ws://127.0.0.1:4433' }],
    attemptWebSocket: async (): Promise<CandidateAttempt> => result,
    attemptWebTransport: async (): Promise<CandidateAttempt> => { throw new Error('no WebTransport endpoint here'); },
    storedHashes: async (): Promise<readonly string[]> => [],
    linkHash: (): string | null => null,
    hasWebTransport: false,
    webTransportConfig: (): AgentTransportConfig => { throw new Error('no WebTransport endpoint here'); },
    inPageConfig: (): Promise<AgentTransportConfig> => inPageConfigOf(provision),
  });
}

function deps(result: CandidateAttempt, restarting: boolean, unanswered: UnansweredDecision): ResolveTransportDeps {
  return {
    profile: { kind: 'desktop' },
    inPageAgent: provision,
    candidates: candidatesAnswering(result),
    unanswered: async (): Promise<UnansweredDecision> => unanswered,
    agentRestarting: (): boolean => restarting,
    grace: graceUnderTest(),
  };
}

describe('an installed agent restarting for an update this page started', () => {
  it.each<UnansweredDecision>(['ask-the-person', 'start-in-page-agent'])(
    'is waited out, not reported unreachable nor replaced by the in-page agent (unanswered: %s)',
    async (unanswered: UnansweredDecision) => {
      await expect(resolveAgentTransportConfig(deps('silent', true, unanswered))).rejects.toThrow(AgentRestartingError);
    },
  );

  it('connects as soon as the new agent answers', async () => {
    expect((await resolveAgentTransportConfig(deps('answers', true, 'ask-the-person'))).config)
      .toEqual({ kind: 'loopback-websocket', url: 'ws://127.0.0.1:4433' });
  });

  // Not the menu-bar instruction any more (2026-12-22): an agent that stays silent past the grace is
  // not running, and the browser runs Citadel (the-browser-takes-over-from-a-desktop-agent-that-quit.test.ts).
  it('after the restart has ended, a silent known agent is waited out for the grace, then the browser runs Citadel', async () => {
    expect((await resolveAgentTransportConfig(deps('silent', false, 'ask-the-person'))).config.kind).toBe('worker');
  });

  it('a permission Chrome has still to ask is not the restart: it is named, for the Allow step', async () => {
    const failure: Promise<unknown> = resolveAgentTransportConfig(deps('permission-not-asked', true, 'ask-the-person'));
    await expect(failure).rejects.toThrow(InstalledAgentUnreachableError);
    await expect(failure).rejects.toMatchObject({ probe: 'permission-not-asked' });
  });
});

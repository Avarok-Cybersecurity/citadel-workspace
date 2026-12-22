import { describe, it, expect } from 'vitest';
import { resolveAgentTransportConfig, AgentTransportUnavailableError } from '../resolve-agent-transport';
import type { InPageAgentSource } from '../lane-seams';
import type { DeviceProfile } from '../device-profile';
import { inPageConfigOf, pageCandidates } from '../page-candidates';
import type { CandidateAttempt, TransportCandidate } from '../transport-candidates';
import type { AgentTransportConfig, InPageAgent } from 'citadel-internal-service-wasm-client';
import type { UnansweredDecision } from '../installed-agent-evidence';
import { InstalledAgentUnreachableError } from '../installed-agent-recovery';
import { graceUnderTest } from './grace-under-test';

// A URL handed through as text; nothing dials it.
const URL_: string = 'ws://127.0.0.1:4433';
const inPage: InPageAgent = {
  createWorker: () => { throw new Error('not constructed by resolution'); },
  agent: {
    stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1_000,
    role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none',
    direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 }, tenant_host_suffix: '.work.avarok.net',
  },
  rtcPageHost: null,
  // No network changes in resolution: it hands the signals through, nothing subscribes.
  networkSignals: { subscribe: (): (() => void) => (): void => undefined },
  liveness: { quietMs: 1, answerMs: 2, graceMs: 3 },
  readyTimeoutMs: 5_000,
  durable: false,
  everUsed: () => { throw new Error('the store is not read in resolution'); },
  startStandby: () => { throw new Error('no standby in resolution'); },
};
const provision: InPageAgentSource = async (): Promise<InPageAgent> => inPage;
const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'android', browser: 'chromium', installed: true, inApp: null };
const worker: Extract<AgentTransportConfig, { kind: 'worker' }> = { kind: 'worker', createWorker: inPage.createWorker, agent: inPage.agent, readyTimeoutMs: inPage.readyTimeoutMs, rtcPageHost: inPage.rtcPageHost, networkSignals: inPage.networkSignals, liveness: inPage.liveness };

interface CountingProbe { candidates: readonly TransportCandidate[]; calls: () => number }

/** The page's real candidate list over one endpoint, each dial answered with `result`. */
function probeReturning(result: CandidateAttempt, inPageAgent: InPageAgentSource | null = provision): CountingProbe {
  let n: number = 0;
  const candidates: readonly TransportCandidate[] = pageCandidates({
    endpoints: [{ id: 'installed-agent', kind: 'websocket', url: URL_ }],
    attemptWebSocket: async (): Promise<CandidateAttempt> => { n += 1; return result; },
    attemptWebTransport: async (): Promise<CandidateAttempt> => { throw new Error('no WebTransport endpoint here'); },
    storedHashes: async (): Promise<readonly string[]> => [],
    linkHash: (): string | null => null,
    hasWebTransport: false,
    webTransportConfig: (): AgentTransportConfig => { throw new Error('no WebTransport endpoint here'); },
    inPageConfig: inPageAgent === null ? null : (): Promise<AgentTransportConfig> => inPageConfigOf(inPageAgent),
  });
  return { candidates, calls: (): number => n };
}

// The unanswered decision these rows hold fixed (today's behaviour); its own rows are below.
// No update is restarting the agent in these rows; an-update-restart-is-waited-out.test.ts has those.
const notRestarting = (): boolean => false;
const start = async (): Promise<UnansweredDecision> => 'start-in-page-agent';
const resolve = async (profile: DeviceProfile, inPageAgent: InPageAgentSource | null, p: CountingProbe, unanswered: () => Promise<UnansweredDecision> = start): Promise<AgentTransportConfig> =>
  (await resolveAgentTransportConfig({ profile, inPageAgent, candidates: p.candidates, unanswered, agentRestarting: notRestarting, grace: graceUnderTest() })).config;

describe('option 3: a desktop agent known here and not answering', () => {
  it('is never started over unasked where the browser refuses the dial: the agent may be running', async () => {
    for (const refusal of ['blocked-by-browser', 'not-allowed-here', 'permission-not-asked'] as const) {
      let asked: number = 0;
      const ask = async (): Promise<UnansweredDecision> => { asked += 1; return 'ask-the-person'; };
      await expect(resolve(desktop, provision, probeReturning(refusal), ask)).rejects.toThrow(InstalledAgentUnreachableError);
      expect(asked).toBe(1);
    }
  });

  it('is waited out while silent, dialled again through the grace, and then the browser runs Citadel', async () => {
    const ask = async (): Promise<UnansweredDecision> => 'ask-the-person';
    const p: CountingProbe = probeReturning('silent');
    const grace: ReturnType<typeof graceUnderTest> = graceUnderTest();
    const run: Awaited<ReturnType<typeof resolveAgentTransportConfig>> = await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, candidates: p.candidates, unanswered: ask, agentRestarting: notRestarting, grace });
    expect(run.config).toEqual(worker);
    expect(grace.slept.reduce((a: number, b: number): number => a + b, 0)).toBe(grace.timing.graceAtLoadMs);
    expect(p.calls()).toBe(1 + grace.slept.length);
    expect(grace.presence.get()).toMatchObject({ kind: 'installed-silent', gaveUp: true });
  });

  it('is not asked about when the installed agent answers', async () => {
    let asked: number = 0;
    const ask = async (): Promise<UnansweredDecision> => { asked += 1; return 'ask-the-person'; };
    expect(await resolve(desktop, provision, probeReturning('answers'), ask)).toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(asked).toBe(0);
  });
});

describe('resolveAgentTransportConfig', () => {
  it('gives a computer whose installed agent answers the loopback URL, after one probe', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolve(desktop, provision, p)).toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(1);
  });

  it('starts the in-page agent on a computer where nothing answers or loopback is refused', async () => {
    for (const result of ['silent', 'blocked-by-browser', 'not-allowed-here', 'permission-not-asked'] as const) {
      expect(await resolve(desktop, provision, probeReturning(result))).toEqual(worker);
    }
  });

  it('keeps a computer on loopback, unprobed, when the build has no in-page agent', async () => {
    const p: CountingProbe = probeReturning('silent', null);
    expect(await resolve(desktop, null, p)).toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(0);
  });

  it('gives a phone the worker without probing', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolve(phone, provision, p)).toEqual(worker);
    expect(p.calls()).toBe(0);
  });

  it('fails with a named reason when a phone has no in-page agent or the platform is unknown', async () => {
    await expect(resolve(phone, null, probeReturning('answers', null))).rejects.toThrow(AgentTransportUnavailableError);
    await expect(resolve({ kind: 'unknown', userAgent: 'x' }, provision, probeReturning('answers')))
      .rejects.toMatchObject({ why: 'unknown-platform' });
  });

  it('says what the installed-agent candidates said, for the watch to decide on', async () => {
    const run: Awaited<ReturnType<typeof resolveAgentTransportConfig>> = await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, candidates: probeReturning('not-allowed-here').candidates, unanswered: start, agentRestarting: notRestarting, grace: graceUnderTest() });
    expect(run.installed).toBe('not-allowed-here');
  });
});

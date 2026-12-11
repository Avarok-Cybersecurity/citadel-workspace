import { describe, it, expect } from 'vitest';
import { resolveAgentTransportConfig, AgentTransportUnavailableError } from '../resolve-agent-transport';
import type { InPageAgentSource } from '../lane-seams';
import type { DeviceProfile } from '../device-profile';
import type { LoopbackProbe } from '../transport-choice';
import type { AgentTransportConfig, InPageAgent } from 'citadel-internal-service-wasm-client';

// A URL handed through as text; nothing dials it.
const URL_: string = 'wss://local.example.test:4433';
const inPage: InPageAgent = {
  createWorker: () => { throw new Error('not constructed by resolution'); },
  agent: {
    stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1_000,
    role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none',
    direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 },
  },
  rtcPageHost: null,
  // No network changes in resolution: it hands the signals through, nothing subscribes.
  networkSignals: { subscribe: (): (() => void) => (): void => undefined },
  liveness: { quietMs: 1, answerMs: 2, graceMs: 3 },
  readyTimeoutMs: 5_000,
  durable: false,
  startStandby: () => { throw new Error('no standby in resolution'); },
};
const provision: InPageAgentSource = async (): Promise<InPageAgent> => inPage;
const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'android', browser: 'chromium', installed: true, inApp: null };
const worker: Extract<AgentTransportConfig, { kind: 'worker' }> = { kind: 'worker', createWorker: inPage.createWorker, agent: inPage.agent, readyTimeoutMs: inPage.readyTimeoutMs, rtcPageHost: inPage.rtcPageHost, networkSignals: inPage.networkSignals, liveness: inPage.liveness };

interface CountingProbe { probe: () => Promise<LoopbackProbe>; calls: () => number }

function probeReturning(result: Exclude<LoopbackProbe, 'not-probed'>): CountingProbe {
  let n: number = 0;
  return { probe: async (): Promise<LoopbackProbe> => { n += 1; return result; }, calls: (): number => n };
}

describe('resolveAgentTransportConfig', () => {
  it('gives a computer whose installed agent answers the loopback URL, after one probe', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, loopbackUrl: URL_, role: 'none', probe: p.probe }))
      .toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(1);
  });

  it('starts the in-page agent on a computer where nothing answers or loopback is refused', async () => {
    for (const result of ['silent', 'blocked-by-browser'] as const) {
      expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, loopbackUrl: URL_, role: 'none', probe: probeReturning(result).probe })).toEqual(worker);
    }
  });

  it('keeps a computer on loopback, unprobed, when the build has no in-page agent', async () => {
    const p: CountingProbe = probeReturning('silent');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: null, loopbackUrl: URL_, role: 'none', probe: p.probe }))
      .toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(0);
  });

  it('gives a phone the worker without probing', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolveAgentTransportConfig({ profile: phone, inPageAgent: provision, loopbackUrl: URL_, role: 'none', probe: p.probe })).toEqual(worker);
    expect(p.calls()).toBe(0);
  });

  it('fails with a named reason when a phone has no in-page agent or the platform is unknown', async () => {
    const p: CountingProbe = probeReturning('answers');
    await expect(resolveAgentTransportConfig({ profile: phone, inPageAgent: null, loopbackUrl: URL_, role: 'none', probe: p.probe }))
      .rejects.toThrow(AgentTransportUnavailableError);
    await expect(resolveAgentTransportConfig({ profile: { kind: 'unknown', userAgent: 'x' }, inPageAgent: provision, loopbackUrl: URL_, role: 'none', probe: p.probe }))
      .rejects.toMatchObject({ why: 'unknown-platform' });
  });
});

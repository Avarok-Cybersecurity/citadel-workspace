import { describe, it, expect } from 'vitest';
import { resolveAgentTransportConfig, AgentTransportUnavailableError } from '../resolve-agent-transport';
import type { InPageAgentProvision } from '../lane-seams';
import type { DeviceProfile } from '../device-profile';
import type { LoopbackProbe } from '../transport-choice';
import type { AgentTransportConfig } from 'citadel-internal-service-wasm-client';

// A URL handed through as text; nothing dials it.
const URL_: string = 'wss://local.example.test:4433';
const provision: InPageAgentProvision = {
  createWorker: () => { throw new Error('not constructed by resolution'); },
  agent: {
    stun_servers: ['a:1', 'b:2', 'c:3'], backend: 'in_memory', server_certificate: 'required', webrtc: 'none',
    direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 },
  },
  rtcPageHost: null,
  readyTimeoutMs: 5_000,
};
const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'android', browser: 'chromium', installed: true, inApp: null };
const worker: Extract<AgentTransportConfig, { kind: 'worker' }> = { kind: 'worker', createWorker: provision.createWorker, agent: provision.agent, readyTimeoutMs: provision.readyTimeoutMs, rtcPageHost: provision.rtcPageHost };

interface CountingProbe { probe: () => Promise<LoopbackProbe>; calls: () => number }

function probeReturning(result: Exclude<LoopbackProbe, 'not-probed'>): CountingProbe {
  let n: number = 0;
  return { probe: async (): Promise<LoopbackProbe> => { n += 1; return result; }, calls: (): number => n };
}

describe('resolveAgentTransportConfig', () => {
  it('gives a computer whose installed agent answers the loopback URL, after one probe', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, loopbackUrl: URL_, probe: p.probe }))
      .toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(1);
  });

  it('starts the in-page agent on a computer where nothing answers or loopback is refused', async () => {
    for (const result of ['silent', 'blocked-by-browser'] as const) {
      expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, loopbackUrl: URL_, probe: probeReturning(result).probe })).toEqual(worker);
    }
  });

  it('keeps a computer on loopback, unprobed, when the build has no in-page agent', async () => {
    const p: CountingProbe = probeReturning('silent');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: null, loopbackUrl: URL_, probe: p.probe }))
      .toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(0);
  });

  it('gives a phone the worker without probing', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolveAgentTransportConfig({ profile: phone, inPageAgent: provision, loopbackUrl: URL_, probe: p.probe })).toEqual(worker);
    expect(p.calls()).toBe(0);
  });

  it('fails with a named reason when a phone has no in-page agent or the platform is unknown', async () => {
    const p: CountingProbe = probeReturning('answers');
    await expect(resolveAgentTransportConfig({ profile: phone, inPageAgent: null, loopbackUrl: URL_, probe: p.probe }))
      .rejects.toThrow(AgentTransportUnavailableError);
    await expect(resolveAgentTransportConfig({ profile: { kind: 'unknown', userAgent: 'x' }, inPageAgent: provision, loopbackUrl: URL_, probe: p.probe }))
      .rejects.toMatchObject({ why: 'unknown-platform' });
  });
});

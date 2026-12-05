import { describe, it, expect } from 'vitest';
import { resolveAgentTransportConfig, AgentTransportUnavailableError } from '../resolve-agent-transport';
import type { InPageAgentProvision } from '../lane-seams';
import type { DeviceProfile } from '../device-profile';
import type { LoopbackProbe } from '../transport-choice';

// A URL handed through as text; nothing dials it.
const URL_: string = 'wss://local.example.test:4433';
// The page's WebRTC host for direct P2P, handed through as an object; nothing here calls it.
const pageHost: InPageAgentProvision['rtcPageHost'] = {
  createPeerConnection: () => { throw new Error('not called by resolution'); },
  createMessageChannel: () => { throw new Error('not called by resolution'); },
};
const provision: InPageAgentProvision = {
  createWorker: () => { throw new Error('not constructed by resolution'); },
  agent: {
    stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1_000,
    role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'page_host',
    direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 },
  },
  readyTimeoutMs: 5_000,
  rtcPageHost: pageHost,
};
const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'android', browser: 'chromium', installed: true, inApp: null };

interface CountingProbe { probe: () => Promise<LoopbackProbe>; calls: () => number }

function probeReturning(result: Exclude<LoopbackProbe, 'not-probed'>): CountingProbe {
  let n: number = 0;
  return { probe: async (): Promise<LoopbackProbe> => { n += 1; return result; }, calls: (): number => n };
}

describe('resolveAgentTransportConfig', () => {
  it('gives a desktop without an in-page agent the loopback URL, as before, and never probes', async () => {
    const p: CountingProbe = probeReturning('silent');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: null, loopbackUrl: URL_, probe: p.probe }))
      .toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(p.calls()).toBe(0);
  });

  it('probes once on a desktop that could run either, and follows the answer', async () => {
    const answers: CountingProbe = probeReturning('answers');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, loopbackUrl: URL_, probe: answers.probe }))
      .toEqual({ kind: 'loopback-websocket', url: URL_ });
    expect(answers.calls()).toBe(1);

    const silent: CountingProbe = probeReturning('silent');
    expect(await resolveAgentTransportConfig({ profile: desktop, inPageAgent: provision, loopbackUrl: URL_, probe: silent.probe }))
      .toMatchObject({ kind: 'worker', agent: provision.agent, readyTimeoutMs: provision.readyTimeoutMs, rtcPageHost: pageHost });
  });

  it('gives a phone the worker without probing', async () => {
    const p: CountingProbe = probeReturning('answers');
    expect(await resolveAgentTransportConfig({ profile: phone, inPageAgent: provision, loopbackUrl: URL_, probe: p.probe }))
      .toMatchObject({ kind: 'worker' });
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

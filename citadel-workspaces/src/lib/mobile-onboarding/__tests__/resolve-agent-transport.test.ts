import { describe, it, expect } from 'vitest';
import { resolveAgentTransportConfig, AgentTransportUnavailableError } from '../resolve-agent-transport';
import type { InPageAgentProvision } from '../lane-seams';
import type { DeviceProfile } from '../device-profile';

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

describe('resolveAgentTransportConfig', () => {
  it('gives a computer the loopback URL, with or without an in-page agent in the build', () => {
    for (const inPageAgent of [null, provision]) {
      expect(resolveAgentTransportConfig({ profile: desktop, inPageAgent, loopbackUrl: URL_ })).toEqual({ kind: 'loopback-websocket', url: URL_ });
    }
  });

  it('gives a phone the worker with every setting the provision holds', () => {
    expect(resolveAgentTransportConfig({ profile: phone, inPageAgent: provision, loopbackUrl: URL_ })).toEqual({
      kind: 'worker', createWorker: provision.createWorker, agent: provision.agent,
      readyTimeoutMs: provision.readyTimeoutMs, rtcPageHost: provision.rtcPageHost,
    });
  });

  it('fails with a named reason when a phone has no in-page agent or the platform is unknown', () => {
    expect(() => resolveAgentTransportConfig({ profile: phone, inPageAgent: null, loopbackUrl: URL_ }))
      .toThrow(AgentTransportUnavailableError);
    expect(() => resolveAgentTransportConfig({ profile: { kind: 'unknown', userAgent: 'x' }, inPageAgent: provision, loopbackUrl: URL_ }))
      .toThrow(expect.objectContaining({ why: 'unknown-platform' }));
  });
});

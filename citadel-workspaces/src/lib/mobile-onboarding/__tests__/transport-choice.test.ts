import { describe, it, expect } from 'vitest';
import { chooseAgentTransport, type LoopbackProbe, type TransportChoice } from '../transport-choice';
import type { DeviceProfile } from '../device-profile';

const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'ios', browser: 'safari', installed: true, inApp: null };
const unknown: DeviceProfile = { kind: 'unknown', userAgent: 'curl/8' };

describe('a desktop without the in-page agent in this build', () => {
  it('keeps the loopback agent, without probing, whatever a probe would say: behaviour as before', () => {
    for (const probe of ['not-probed', 'answers', 'silent', 'blocked-by-browser'] as LoopbackProbe[]) {
      expect(chooseAgentTransport(desktop, 'not-provisioned', probe)).toEqual<TransportChoice>({ kind: 'loopback-websocket', why: 'only-transport-in-this-build' });
    }
  });
});

describe('a desktop with the in-page agent available', () => {
  it('asks for a probe before deciding', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'not-probed')).toEqual({ kind: 'probe-needed' });
  });

  it('uses the installed agent when it answers', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'answers')).toEqual({ kind: 'loopback-websocket', why: 'agent-answers' });
  });

  it('stays on loopback when the browser is what blocks it, so the permission advice still applies', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'blocked-by-browser')).toEqual({ kind: 'loopback-websocket', why: 'browser-blocks-loopback' });
  });

  it('runs the agent in the page when nothing is installed', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'silent')).toEqual({ kind: 'worker', why: 'no-local-agent' });
  });
});

describe('a phone', () => {
  it('always runs the agent in the page, and never probes loopback', () => {
    for (const probe of ['not-probed', 'answers', 'silent'] as LoopbackProbe[]) {
      expect(chooseAgentTransport(phone, 'provisioned', probe)).toEqual({ kind: 'worker', why: 'mobile' });
    }
  });

  it('is an explicit error when this build has no in-page agent', () => {
    expect(chooseAgentTransport(phone, 'not-provisioned', 'not-probed')).toEqual({ kind: 'unavailable', why: 'in-page-agent-not-provisioned' });
  });
});

describe('an unknown platform', () => {
  it('is an explicit error, whatever else is known', () => {
    for (const provision of ['provisioned', 'not-provisioned'] as const) {
      expect(chooseAgentTransport(unknown, provision, 'answers')).toEqual({ kind: 'unavailable', why: 'unknown-platform' });
    }
  });
});

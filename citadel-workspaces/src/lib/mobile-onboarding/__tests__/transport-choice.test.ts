import { describe, it, expect } from 'vitest';
import { chooseAgentTransport, type LoopbackProbe, type TransportChoice } from '../transport-choice';
import type { DeviceProfile } from '../device-profile';

const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'ios', browser: 'safari', installed: true, inApp: null };
const unknown: DeviceProfile = { kind: 'unknown', userAgent: 'curl/8' };
const PROBES: readonly LoopbackProbe[] = ['not-probed', 'answers', 'silent', 'blocked-by-browser'];

describe('a computer', () => {
  it('asks for one probe before deciding', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'not-probed', 'none')).toEqual({ kind: 'probe-needed' });
  });

  it('uses the installed agent when it answers', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'answers', 'none')).toEqual<TransportChoice>({ kind: 'loopback-websocket', why: 'agent-answers' });
  });

  it('opens on the accounts this browser ran last, to hand them over, and on the installed agent once it follows it', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'answers', 'writer')).toEqual({ kind: 'worker', why: 'accounts-to-hand-over' });
    expect(chooseAgentTransport(desktop, 'provisioned', 'answers', 'standby')).toEqual({ kind: 'loopback-websocket', why: 'agent-answers' });
  });

  it('starts the in-page agent at once when nothing answers, or the browser refuses loopback', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'silent', 'none')).toEqual({ kind: 'worker', why: 'no-local-agent' });
    expect(chooseAgentTransport(desktop, 'provisioned', 'blocked-by-browser', 'none')).toEqual({ kind: 'worker', why: 'loopback-refused' });
  });

  it('keeps loopback, unprobed, in a build without the in-page agent: nothing else could run', () => {
    for (const probe of PROBES) {
      expect(chooseAgentTransport(desktop, 'not-provisioned', probe, 'none')).toEqual({ kind: 'loopback-websocket', why: 'only-transport-in-this-build' });
    }
  });
});

describe('a phone', () => {
  it('runs the agent in the page and never probes: it has no installed agent', () => {
    for (const probe of PROBES) expect(chooseAgentTransport(phone, 'provisioned', probe, 'none')).toEqual({ kind: 'worker', why: 'mobile' });
  });

  it('is an explicit error when this build has no in-page agent', () => {
    expect(chooseAgentTransport(phone, 'not-provisioned', 'not-probed', 'none')).toEqual({ kind: 'unavailable', why: 'in-page-agent-not-provisioned' });
  });
});

describe('an unknown platform', () => {
  it('is an explicit error, whatever else is known', () => {
    for (const provision of ['provisioned', 'not-provisioned'] as const) {
      expect(chooseAgentTransport(unknown, provision, 'answers', 'none')).toEqual({ kind: 'unavailable', why: 'unknown-platform' });
    }
  });
});


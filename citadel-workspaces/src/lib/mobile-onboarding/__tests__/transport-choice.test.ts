import { describe, it, expect } from 'vitest';
import { chooseAgentTransport, runsInstalledAgent, type TransportChoice } from '../transport-choice';
import type { DeviceProfile } from '../device-profile';

const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'ios', browser: 'safari', installed: true, inApp: null };
const unknown: DeviceProfile = { kind: 'unknown', userAgent: 'curl/8' };

describe('a computer', () => {
  it('uses the installed agent on loopback, whether or not this build ships the in-page one', () => {
    for (const provision of ['provisioned', 'not-provisioned'] as const) {
      expect(chooseAgentTransport(desktop, provision)).toEqual<TransportChoice>({ kind: 'loopback-websocket', why: 'computer-uses-installed-agent' });
    }
  });
});

describe('a phone', () => {
  it('runs the agent in the page', () => {
    expect(chooseAgentTransport(phone, 'provisioned')).toEqual({ kind: 'worker', why: 'mobile' });
  });

  it('is an explicit error when this build has no in-page agent', () => {
    expect(chooseAgentTransport(phone, 'not-provisioned')).toEqual({ kind: 'unavailable', why: 'in-page-agent-not-provisioned' });
  });
});

describe('an unknown platform', () => {
  it('is an explicit error, whatever else is known', () => {
    for (const provision of ['provisioned', 'not-provisioned'] as const) {
      expect(chooseAgentTransport(unknown, provision)).toEqual({ kind: 'unavailable', why: 'unknown-platform' });
    }
  });
});

describe('runsInstalledAgent', () => {
  it('is true on a computer, whose page talks to the installed agent and may offer its updates', () => {
    expect(runsInstalledAgent(desktop)).toBe(true);
  });

  it('is false on a phone and on an unknown platform: neither has an installed agent to update', () => {
    expect(runsInstalledAgent(phone)).toBe(false);
    expect(runsInstalledAgent(unknown)).toBe(false);
  });
});

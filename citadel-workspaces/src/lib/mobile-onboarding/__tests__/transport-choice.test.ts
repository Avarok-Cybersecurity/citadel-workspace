import { describe, it, expect } from 'vitest';
import { chooseAgentTransport, type LoopbackProbe, type TransportChoice } from '../transport-choice';
import type { DeviceProfile } from '../device-profile';

const desktop: DeviceProfile = { kind: 'desktop' };
const phone: DeviceProfile = { kind: 'mobile', os: 'ios', browser: 'safari', installed: true, inApp: null };
const unknown: DeviceProfile = { kind: 'unknown', userAgent: 'curl/8' };
// The unanswered decision these rows hold fixed; its own rows are in the last block.
const START = 'start-in-page-agent' as const;
const PROBES: readonly LoopbackProbe[] = ['not-probed', 'answers', 'silent', 'blocked-by-browser', 'not-allowed-here', 'permission-not-asked'];

describe('a computer', () => {
  it('asks for one probe before deciding', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'not-probed', START)).toEqual({ kind: 'probe-needed' });
  });

  it('uses the installed agent when it answers', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'answers', START)).toEqual<TransportChoice>({ kind: 'loopback', why: 'agent-answers' });
  });

  it('starts the in-page agent at once when nothing answers, or the browser refuses loopback', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'silent', START)).toEqual({ kind: 'worker', why: 'no-local-agent' });
    expect(chooseAgentTransport(desktop, 'provisioned', 'blocked-by-browser', START)).toEqual({ kind: 'worker', why: 'loopback-refused' });
  });

  it('starts the in-page agent where the browser refuses loopback from this page (Safari), or has yet to ask', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'not-allowed-here', START)).toEqual({ kind: 'worker', why: 'loopback-not-allowed-here' });
    expect(chooseAgentTransport(desktop, 'provisioned', 'permission-not-asked', START)).toEqual({ kind: 'worker', why: 'loopback-permission-not-asked' });
  });

  it('keeps loopback, unprobed, in a build without the in-page agent: nothing else could run', () => {
    for (const probe of PROBES) {
      expect(chooseAgentTransport(desktop, 'not-provisioned', probe, START)).toEqual({ kind: 'loopback', why: 'only-transport-in-this-build' });
    }
  });
});

describe('a phone', () => {
  it('runs the agent in the page and never probes: it has no installed agent', () => {
    for (const probe of PROBES) expect(chooseAgentTransport(phone, 'provisioned', probe, START)).toEqual({ kind: 'worker', why: 'mobile' });
  });

  it('is an explicit error when this build has no in-page agent', () => {
    expect(chooseAgentTransport(phone, 'not-provisioned', 'not-probed', START)).toEqual({ kind: 'unavailable', why: 'in-page-agent-not-provisioned' });
  });
});

describe('an unknown platform', () => {
  it('is an explicit error, whatever else is known', () => {
    for (const provision of ['provisioned', 'not-provisioned'] as const) {
      expect(chooseAgentTransport(unknown, provision, 'answers', START)).toEqual({ kind: 'unavailable', why: 'unknown-platform' });
    }
  });
});


describe('a computer where a desktop agent is known but did not answer (option 3)', () => {
  const UNANSWERED: readonly LoopbackProbe[] = ['silent', 'blocked-by-browser', 'not-allowed-here', 'permission-not-asked'];

  it('asks the person instead of starting the in-page agent, whatever the reason it was not reached', () => {
    for (const probe of UNANSWERED) {
      expect(chooseAgentTransport(desktop, 'provisioned', probe, 'ask-the-person')).toEqual({ kind: 'ask-person', why: 'installed-agent-unreachable' });
    }
  });

  it('never asks when the agent answered, before a probe, on a phone, or with no in-page agent to take over', () => {
    expect(chooseAgentTransport(desktop, 'provisioned', 'answers', 'ask-the-person')).toEqual({ kind: 'loopback', why: 'agent-answers' });
    expect(chooseAgentTransport(desktop, 'provisioned', 'not-probed', 'ask-the-person')).toEqual({ kind: 'probe-needed' });
    expect(chooseAgentTransport(phone, 'provisioned', 'silent', 'ask-the-person')).toEqual({ kind: 'worker', why: 'mobile' });
    expect(chooseAgentTransport(desktop, 'not-provisioned', 'silent', 'ask-the-person')).toEqual({ kind: 'loopback', why: 'only-transport-in-this-build' });
  });
});

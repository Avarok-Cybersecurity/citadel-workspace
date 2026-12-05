import { describe, it, expect } from 'vitest';
import { AgentTransportFailedError, createTransportReadiness, type TransportReadinessSource } from '../transport-readiness';

/**
 * What a door reads (use-agent-reachable.ts): choosing again after a failure is still an
 * unreachable agent; choosing again after a ready transport is a leader change or a handover.
 */
describe('what transport readiness last settled on', () => {
  it('is nothing before the first choice settles', () => {
    const r: TransportReadinessSource = createTransportReadiness();
    expect(r.lastSettled()).toBeNull();
  });

  it('is kept while the tab chooses again', () => {
    const r: TransportReadinessSource = createTransportReadiness();
    r.failed(new AgentTransportFailedError('did-not-open', 'refused'));
    r.selecting();
    expect(r.get().kind).toBe('selecting');
    expect(r.lastSettled()).toBe('failed');
    r.ready('loopback');
    r.selecting();
    expect(r.lastSettled()).toBe('ready');
    r.following();
    expect(r.lastSettled()).toBe('following');
  });

  it('takes a handover\'s outcome only when the handover ends', () => {
    const r: TransportReadinessSource = createTransportReadiness();
    r.ready('worker');
    const release: () => void = r.hold();
    r.failed(new AgentTransportFailedError('did-not-open', 'mid-handover'));
    expect(r.lastSettled()).toBe('ready');
    r.ready('loopback');
    release();
    expect(r.lastSettled()).toBe('ready');
    expect(r.get()).toEqual({ kind: 'ready', mode: 'loopback' });
  });
});

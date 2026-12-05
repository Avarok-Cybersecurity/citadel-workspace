import { describe, expect, it } from 'vitest';
import { AgentTransportFailedError, createTransportReadiness, type SettledTransport, type TransportReadinessSource } from '../transport-readiness';

describe('transport readiness held by a handover', () => {
  it('stays selecting while the handover opens transports, then enters the last one', async () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    readiness.ready('worker');
    const release: () => void = readiness.hold();
    expect(readiness.get().kind).toBe('selecting');

    let answered: SettledTransport | null = null;
    const waiting: Promise<void> = readiness.whenReady().then((m: SettledTransport): void => { answered = m; });
    readiness.selecting();
    readiness.ready('loopback');
    await Promise.resolve();
    expect(readiness.get().kind).toBe('selecting');
    expect(answered).toBeNull();

    release();
    await waiting;
    expect(answered).toBe('loopback');
    expect(readiness.get()).toEqual({ kind: 'ready', mode: 'loopback' });
  });

  it('enters the failure a step reported last', async () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    const release: () => void = readiness.hold();
    const waiting: Promise<SettledTransport> = readiness.whenReady();
    readiness.ready('loopback');
    readiness.failed(new AgentTransportFailedError('did-not-open', 'gone'));
    release();
    await expect(waiting).rejects.toMatchObject({ reason: 'did-not-open' });
  });

  it('keeps selecting when the handover ends on no transport', () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    const release: () => void = readiness.hold();
    readiness.ready('loopback');
    readiness.selecting();
    release();
    expect(readiness.get().kind).toBe('selecting');
  });

  it('refuses a second handover while one holds it', () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    const release: () => void = readiness.hold();
    expect(() => readiness.hold()).toThrow(/already held/);
    release();
    expect(() => readiness.hold()).not.toThrow();
  });
});

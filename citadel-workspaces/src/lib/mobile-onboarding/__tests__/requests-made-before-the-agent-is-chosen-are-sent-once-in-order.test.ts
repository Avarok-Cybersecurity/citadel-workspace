import { describe, expect, it } from 'vitest';
import { AgentTransportFailedError, createTransportReadiness, type TransportReadinessSource } from '../transport-readiness';
import { createAgentRequestQueue, type AgentRequestQueue } from '../agent-request-queue';

/** Lets every queued microtask run, so "not yet sent" is a real observation. */
const settle = async (): Promise<void> => { for (let i: number = 0; i < 20; i++) await Promise.resolve(); };

interface World { readiness: TransportReadinessSource; queue: AgentRequestQueue; sent: string[]; starts: number; follower: boolean }

function world(): World {
  const readiness: TransportReadinessSource = createTransportReadiness();
  // As the service's init does: a new attempt leaves a failure behind and selects again.
  const start: () => Promise<void> = async (): Promise<void> => { w.starts += 1; if (readiness.get().kind === 'failed') readiness.selecting(); };
  const w: World = { readiness, sent: [], starts: 0, follower: false, queue: createAgentRequestQueue({ readiness, start, followsLeader: (): boolean => w.follower }) };
  return w;
}

const request = (w: World, name: string): Promise<void> => w.queue.submit(async (): Promise<void> => { w.sent.push(`${w.readiness.get().kind}:${name}`); });

describe('the agent request queue', () => {
  it('holds a request made while selecting and sends it once the worker is ready', async () => {
    const w: World = world();
    const done: Promise<void> = request(w, 'Connect');
    await settle();
    expect(w.sent).toEqual([]);
    expect(w.starts).toBe(1);
    w.readiness.ready('worker');
    await done;
    expect(w.sent).toEqual(['ready:Connect']);
  });

  it('does the same when loopback is chosen', async () => {
    const w: World = world();
    const done: Promise<void> = request(w, 'Connect');
    w.readiness.ready('loopback');
    await done;
    expect(w.sent).toEqual(['ready:Connect']);
  });

  it('sends in the order the requests were made, each exactly once', async () => {
    const w: World = world();
    const all: Promise<void>[] = ['a', 'b', 'c', 'd'].map((n: string): Promise<void> => request(w, n));
    await settle();
    w.readiness.ready('worker');
    all.push(request(w, 'e'));
    await Promise.all(all);
    expect(w.sent).toEqual(['ready:a', 'ready:b', 'ready:c', 'ready:d', 'ready:e']);
  });

  it('queues what is made during a handover for the transport that follows', async () => {
    const w: World = world();
    w.readiness.ready('worker');
    await request(w, 'before');
    w.readiness.selecting();
    const during: Promise<void> = request(w, 'during');
    await settle();
    expect(w.sent).toEqual(['ready:before']);
    w.readiness.ready('loopback');
    await during;
    expect(w.sent).toEqual(['ready:before', 'ready:during']);
  });

  it('rejects every queued request with the typed failure, and sends none of them', async () => {
    const w: World = world();
    const failure: AgentTransportFailedError = new AgentTransportFailedError('did-not-open', 'The agent did not start.');
    const a: Promise<void> = request(w, 'a');
    const b: Promise<void> = request(w, 'b');
    await settle();
    w.readiness.failed(failure);
    await expect(a).rejects.toBe(failure);
    await expect(b).rejects.toBe(failure);
    expect(w.sent).toEqual([]);
  });

  it('asks for the transport again after a failure, rather than replaying it', async () => {
    const w: World = world();
    w.readiness.failed(new AgentTransportFailedError('did-not-open', 'The agent did not start.'));
    const retried: Promise<void> = request(w, 'retry');
    await settle();
    expect(w.starts).toBe(1);
    expect(w.readiness.get().kind).toBe('selecting');
    expect(w.sent).toEqual([]);
    w.readiness.ready('worker');
    await retried;
    expect(w.sent).toEqual(['ready:retry']);
  });

  it('rejects only the request whose own send failed, and carries on', async () => {
    const w: World = world();
    w.readiness.ready('worker');
    const bad: Promise<void> = w.queue.submit(async (): Promise<void> => { throw new Error('socket write failed'); });
    const good: Promise<void> = request(w, 'next');
    await expect(bad).rejects.toThrow('socket write failed');
    await good;
    expect(w.sent).toEqual(['ready:next']);
  });

  it('does not hold a follower tab, whose leader waits on its own transport', async () => {
    const w: World = world();
    w.follower = true;
    await request(w, 'proxied');
    expect(w.sent).toEqual(['selecting:proxied']);
  });

  it('readiness: a waiter made while selecting learns the outcome', async () => {
    const r: TransportReadinessSource = createTransportReadiness();
    const seen: string[] = [];
    const off: () => void = r.subscribe((): void => { seen.push(r.get().kind); });
    const waiting: Promise<string> = r.whenReady();
    r.ready('worker');
    await expect(waiting).resolves.toBe('worker');
    r.selecting();
    off();
    r.ready('loopback');
    expect(seen).toEqual(['ready', 'selecting']);
    await expect(r.whenReady()).resolves.toBe('loopback');
  });
});

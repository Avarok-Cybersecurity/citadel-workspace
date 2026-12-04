/**
 * The page's wake (wake.ts): a wake address or a worker message asks the mailbox port to fetch,
 * the address loses its wake keys, other messages are ignored, and wakes never overlap.
 */
import { describe, expect, it } from 'vitest';
import { installPushWake, wakeFromMessage, wakeFromSearch, type MailboxWakePort, type WakeRequest } from '../wake';

const FETCH_7: number[] = [0x01, 0x81, 0x82, 0x00, 0x81, 0x07];

type RecordingPort = MailboxWakePort & { calls: WakeRequest[]; release: () => void };

function recordingPort(): RecordingPort {
  const calls: WakeRequest[] = [];
  let release: () => void = (): void => {};
  return {
    calls,
    release: (): void => release(),
    fetchWaiting: (request: WakeRequest): Promise<void> => {
      calls.push(request);
      return new Promise<void>((resolve: () => void): void => { release = resolve; });
    },
  };
}

const flush = async (): Promise<void> => { for (let i: number = 0; i < 5; i += 1) await Promise.resolve(); };

describe('reading a wake', () => {
  it('takes the notice from the address and strips only the wake keys', () => {
    expect(wakeFromSearch('?wake=push&notice=AYGCAIEH&tab=chat')).toEqual({ wake: { notice: Uint8Array.from(FETCH_7) }, rest: '?tab=chat' });
    expect(wakeFromSearch('?wake=push')).toEqual({ wake: { notice: null }, rest: '' });
    expect(wakeFromSearch('?wake=other&x=1')).toEqual({ wake: null, rest: '?wake=other&x=1' });
    expect(wakeFromSearch('?wake=push&notice=not%20base64!')).toEqual({ wake: { notice: null }, rest: '' });
  });

  it('answers only the worker\'s wake message', () => {
    expect(wakeFromMessage({ type: 'citadel-push-wake', notice: 'AYGCAIEH' })).toEqual({ notice: Uint8Array.from(FETCH_7) });
    expect(wakeFromMessage({ type: 'citadel-push-wake', notice: 5 })).toEqual({ notice: null });
    for (const other of [null, 'citadel-push-wake', { type: 'SKIP_WAITING' }, { notice: 'AYGCAIEH' }]) expect(wakeFromMessage(other)).toBeNull();
  });
});

describe('installing the wake', () => {
  const win = (search: string, replaced: string[], listeners: ((d: unknown) => void)[]): Parameters<typeof installPushWake>[0] => ({
    address: { pathname: '/workspace', search, hash: '#top' },
    replaceUrl: (url: string): void => { replaced.push(url); },
    onWorkerMessage: (listener: (d: unknown) => void): (() => void) => { listeners.push(listener); return (): void => {}; },
  });

  it('fetches at boot when opened from a notification, and cleans the address', async () => {
    const port: RecordingPort = recordingPort();
    const replaced: string[] = [];
    installPushWake(win('?wake=push&notice=AYGCAIEH', replaced, []), port, (e: unknown): never => { throw e; });
    expect(port.calls).toEqual([{ notice: Uint8Array.from(FETCH_7) }]);
    expect(replaced).toEqual(['/workspace#top']);
  });

  it('does nothing at boot without a wake address', () => {
    const port: RecordingPort = recordingPort();
    const replaced: string[] = [];
    installPushWake(win('?tab=chat', replaced, []), port, (e: unknown): never => { throw e; });
    expect(port.calls).toEqual([]);
    expect(replaced).toEqual([]);
  });

  it('fetches on a worker wake message, and folds wakes that arrive mid-fetch into one more', async () => {
    const port: RecordingPort = recordingPort();
    const listeners: ((d: unknown) => void)[] = [];
    installPushWake(win('', [], listeners), port, (e: unknown): never => { throw e; });
    listeners[0]({ type: 'something-else' });
    expect(port.calls).toHaveLength(0);
    listeners[0]({ type: 'citadel-push-wake', notice: 'AYGCAIEH' });
    listeners[0]({ type: 'citadel-push-wake', notice: null });
    listeners[0]({ type: 'citadel-push-wake', notice: null });
    expect(port.calls).toHaveLength(1);
    port.release();
    await flush();
    expect(port.calls).toHaveLength(2);
    port.release();
    await flush();
    expect(port.calls).toHaveLength(2);
  });

  it('reports a failed fetch and still wakes next time', async () => {
    const reported: unknown[] = [];
    let calls: number = 0;
    const listeners: ((d: unknown) => void)[] = [];
    installPushWake(win('', [], listeners), { fetchWaiting: async (): Promise<void> => { calls += 1; throw new Error('agent down'); } }, (e: unknown): void => { reported.push(e); });
    listeners[0]({ type: 'citadel-push-wake' });
    await flush();
    listeners[0]({ type: 'citadel-push-wake' });
    await flush();
    expect(calls).toBe(2);
    expect(reported).toHaveLength(2);
  });
});

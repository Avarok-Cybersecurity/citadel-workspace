/** What Cloudflare's trace says of this browser's key exchange, and that it is read once. */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { kexOfTrace, probeOnce, type BrowserKex } from '../browser-kex';

const trace = (kex: string): string => `fl=1\nh=work.avarok.net\nip=192.0.2.1\nhttp=http/2\ntls=TLSv1.3\n${kex}\nwarp=off\n`;

describe('the trace', () => {
  it('a hybrid or pure ML-KEM group is post-quantum', () => {
    expect(kexOfTrace(trace('kex=X25519MLKEM768'))).toBe('post-quantum');
    expect(kexOfTrace(trace('kex=MLKEM768'))).toBe('post-quantum');
  });

  it('a classical group is classical', () => {
    expect(kexOfTrace(trace('kex=X25519'))).toBe('classical');
    expect(kexOfTrace(trace('kex=P-256'))).toBe('classical');
  });

  it('a trace without kex, or an empty one, says nothing', () => {
    expect(kexOfTrace(trace('loc=DE'))).toBe('unknown');
    expect(kexOfTrace(trace('kex='))).toBe('unknown');
    expect(kexOfTrace('')).toBe('unknown');
  });
});

describe('the probe', () => {
  it('reads the trace once and records it', async () => {
    const store: ValueStore<BrowserKex> = createValueStore<BrowserKex>('test-kex', 'unknown');
    const readTrace: Mock<() => Promise<string | null>> = vi.fn(async (): Promise<string | null> => trace('kex=X25519'));
    const probe: () => Promise<void> = probeOnce({ readTrace, report: vi.fn() }, store);
    await Promise.all([probe(), probe()]);
    await probe();
    expect(readTrace).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe('classical');
  });

  it('a page without a trace, or a failed read, leaves it unknown', async () => {
    const none: ValueStore<BrowserKex> = createValueStore<BrowserKex>('test-kex-none', 'unknown');
    await probeOnce({ readTrace: async (): Promise<string | null> => null, report: vi.fn() }, none)();
    expect(none.get()).toBe('unknown');

    const failed: ValueStore<BrowserKex> = createValueStore<BrowserKex>('test-kex-failed', 'unknown');
    const report: Mock<(what: string, error: unknown) => void> = vi.fn();
    await probeOnce({ readTrace: async (): Promise<string | null> => { throw new Error('offline'); }, report }, failed)();
    expect(failed.get()).toBe('unknown');
    expect(report).toHaveBeenCalledTimes(1);
  });
});

/** The "agent seen on this device" record: written on a loopback connection only, read once at start. */
import { describe, it, expect } from 'vitest';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installAgentSeen, seenFromRecord, type AgentSeen, type AgentSeenPorts } from '../agent-seen';

interface Device { ports: AgentSeenPorts; written: number[]; reports: string[] }

// Reads succeed unless a case says otherwise.
function device(stored: unknown, readFails: boolean = false): Device {
  const written: number[] = [];
  const reports: string[] = [];
  return {
    written,
    reports,
    ports: {
      read: (): Promise<unknown> => (readFails ? Promise.reject(new Error('no IndexedDB')) : Promise.resolve(stored)),
      write: (at: number): Promise<void> => { written.push(at); return Promise.resolve(); },
      now: (): number => 1_700_000_000_000,
      report: (what: string): void => { reports.push(what); },
    },
  };
}

function install(d: Device, mode: AgentMode): { store: ValueStore<AgentSeen>; succeed: () => void } {
  const store: ValueStore<AgentSeen> = createValueStore<AgentSeen>('test-agent-seen', 'unknown');
  let success: () => void = (): void => undefined;
  installAgentSeen({ on: (event: string, handler: (p: unknown) => void): void => { if (event === 'on-ws-connection-success') success = (): void => handler(undefined); }, mode: () => mode, ports: d.ports, store });
  return { store, succeed: success };
}

const settle = (): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

describe('the agent-seen record', () => {
  it('reads a stored time as seen and nothing as never', () => {
    expect(seenFromRecord(1_700_000_000_000)).toBe('seen');
    for (const nothing of [undefined, null, 'yes', Number.NaN]) expect(seenFromRecord(nothing)).toBe('never');
  });

  it('says never on a fresh device, and seen once the installed agent answers', async () => {
    const d: Device = device(undefined);
    const { store, succeed } = install(d, 'loopback');
    await settle();
    expect(store.get()).toBe('never');
    succeed();
    await settle();
    expect(store.get()).toBe('seen');
    expect(d.written).toEqual([1_700_000_000_000]);
  });

  it('does not count the in-page agent: it says nothing about what is installed', async () => {
    const d: Device = device(undefined);
    const { store, succeed } = install(d, 'worker');
    succeed();
    await settle();
    expect(store.get()).toBe('never');
    expect(d.written).toEqual([]);
  });

  it('stays unknown, and says why, when the record cannot be read', async () => {
    const d: Device = device(undefined, true);
    const { store } = install(d, 'loopback');
    await settle();
    expect(store.get()).toBe('unknown');
    expect(d.reports).toHaveLength(1);
  });
});

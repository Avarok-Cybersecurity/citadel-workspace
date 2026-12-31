import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { AgentNotConnectedError } from '@/lib/agent-conversations/agent-not-connected';
import type { BooleanSignal } from '@/lib/browser-signals';
import type { MachineView } from '../figures';
import { ASK_AGAIN_MS, ASK_EVERY_MS, watchMachine, type MachinePorts } from '../watch-machine';

const ANSWER: MachineStatsResponse = { cid: 0n, request_id: 'r', agent: { version: null, uptime_s: 1n, memory_bytes: null, cpu_percent: null }, machine: null };

interface Rig { ports: MachinePorts; shown: BooleanSignal; show: (on: boolean) => void; connect: () => void; asked: () => number; said: MachineView[]; reads: () => Promise<boolean>; ask: () => Promise<MachineStatsResponse> }
let rig: Rig;
beforeEach((): void => {
  vi.useFakeTimers();
  let on: boolean = true;
  let asked: number = 0;
  const listeners: Set<() => void> = new Set();
  const connected: Set<() => void> = new Set();
  const joined = (set: Set<() => void>, run: () => void): (() => void) => { set.add(run); return (): void => { set.delete(run); }; };
  rig = {
    said: [], asked: (): number => asked,
    reads: async (): Promise<boolean> => true, ask: async (): Promise<MachineStatsResponse> => ANSWER,
    show: (next: boolean): void => { on = next; listeners.forEach((l) => l()); },
    connect: (): void => connected.forEach((l) => l()),
    shown: { read: (): boolean => on, subscribe: (l: () => void): (() => void) => joined(listeners, l) },
    ports: {
      reads: (): Promise<boolean> => rig.reads(), ask: (): Promise<MachineStatsResponse> => { asked += 1; return rig.ask(); },
      onConnected: (run: () => void): (() => void) => joined(connected, run),
      after: (ms: number, run: () => void): (() => void) => { const t: ReturnType<typeof setTimeout> = setTimeout(run, ms); return (): void => clearTimeout(t); },
    },
  };
});
const start = (): (() => void) => watchMachine(rig.ports, rig.shown, (view) => rig.said.push(view));
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe('a computer is asked about only while it is shown', () => {
  it('asks once a second, stops when hidden, and goes on when shown again', async () => {
    const stop: () => void = start();
    await pass(3 * ASK_EVERY_MS);
    expect(rig.asked()).toBe(4);
    rig.show(false);
    await pass(60_000);
    expect(rig.asked()).toBe(4);
    rig.show(true);
    await pass(0);
    expect(rig.asked()).toBe(5);
    stop();
    await pass(60_000);
    expect(rig.asked()).toBe(5);
  });

  it('asks nothing before it is shown', async () => {
    rig.show(false);
    start();
    await pass(10_000);
    expect(rig.asked()).toBe(0);
  });

  it('never has two questions out, however slow the answer', async () => {
    let answer: (a: MachineStatsResponse) => void = (): void => undefined;
    rig.ask = (): Promise<MachineStatsResponse> => new Promise((resolve) => { answer = resolve; });
    start();
    await pass(20_000);
    expect(rig.asked()).toBe(1);
    answer(ANSWER);
    await pass(ASK_EVERY_MS);
    expect(rig.asked()).toBe(2);
  });

  it('does not ask an agent that did not say it answers, until another one connects', async () => {
    rig.reads = async (): Promise<boolean> => false;
    start();
    await pass(60_000);
    expect(rig.asked()).toBe(0);
    expect(rig.said).toEqual([{ kind: 'missing', why: 'older' }]);
    rig.reads = async (): Promise<boolean> => true;
    rig.connect();
    await pass(0);
    expect(rig.said.at(-1)?.kind).toBe('live');
  });

  it('asks again of an agent that connected while the last question was out', async () => {
    let old: (reads: boolean) => void = (): void => undefined;
    rig.reads = (): Promise<boolean> => new Promise((resolve) => { old = resolve; });
    start();
    rig.reads = async (): Promise<boolean> => true;
    rig.connect();
    old(false);
    await pass(0);
    expect(rig.said.at(-1)?.kind).toBe('live');
  });

  it('says why there are no figures, and tries again', async () => {
    rig.reads = (): Promise<boolean> => Promise.reject(new AgentNotConnectedError());
    start();
    await pass(0);
    expect(rig.said.at(-1)).toEqual({ kind: 'missing', why: 'not-connected' });
    rig.reads = async (): Promise<boolean> => true;
    rig.ask = (): Promise<MachineStatsResponse> => Promise.reject(new Error('no answer'));
    await pass(ASK_AGAIN_MS);
    expect(rig.said.at(-1)).toEqual({ kind: 'missing', why: 'silent' });
  });
});

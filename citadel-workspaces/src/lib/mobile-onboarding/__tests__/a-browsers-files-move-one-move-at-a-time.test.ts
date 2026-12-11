/** What starts a move of the files a browser kept: one at a time, and only to an agent that takes them. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import { keptFilesMover } from '../../websocket/kept-files-move';

afterEach((): void => { vi.restoreAllMocks(); });

describe('moving the files this browser kept', () => {
  const nothing = async (): Promise<InternalServiceResponse> => ({ KeptFiles: { cid: 0n, request_id: null, answer: { Files: [] } } });
  function mover(over: { taken?: boolean; following?: boolean; list?: () => Promise<InternalServiceResponse> }): { move: () => Promise<void>; asked: () => number; reports: () => number; told: boolean[] } {
    const told: boolean[] = [];
    let asked: number = 0;
    let reports: number = 0;
    const move: () => Promise<void> = keptFilesMover({
      taken: (): boolean => over.taken ?? true, following: (): boolean => over.following ?? true, leaseTtlMs: 30_000,
      installed: { request: nothing }, standby: { request: (): Promise<InternalServiceResponse> => { asked += 1; return (over.list ?? nothing)(); } },
      moving: (now: boolean): void => { told.push(now); },
      report: (): void => { reports += 1; },
    });
    return { told, move, asked: (): number => asked, reports: (): number => reports };
  }

  it('asks only an agent that takes files, and only while the page follows it', async () => {
    for (const over of [{ taken: false }, { following: false }]) {
      const m: ReturnType<typeof mover> = mover(over);
      await m.move();
      expect(m.asked()).toBe(0);
    }
  });

  it('runs one move at a time, and another after one that failed', async () => {
    const warned: ReturnType<typeof vi.spyOn> = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    let fail: (e: Error) => void = (): void => undefined;
    let calls: number = 0;
    const m: ReturnType<typeof mover> = mover({ list: (): Promise<InternalServiceResponse> => {
      calls += 1;
      return calls === 1 ? new Promise((_, reject): void => { fail = reject; }) : nothing();
    } });
    const first: Promise<void> = m.move();
    await m.move();
    expect(m.asked()).toBe(1);
    fail(new Error('the standby closed'));
    await first;
    expect([warned.mock.calls.length, m.reports()]).toEqual([1, 0]);
    await m.move();
    expect([m.asked(), m.reports()]).toEqual([2, 1]);
    expect(m.told).toEqual([true, false, true, false]);
  });
});

/**
 * What a page finds after a reload: the role its browser's agent last had, what makes that agent
 * the writer, and following the installed agent without a handover first. The agents are scripted
 * `HandoverPort`s under the library's own mirror schedule, whose timer is run by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InternalServiceRequest, InternalServiceResponse, MirrorResult, StandbyAgent, WriterLease } from 'citadel-internal-service-wasm-client';
import { browserAgentRole, setBrowserAgentRole, showsAnAccount } from '../browser-agent-role';
import { followInstalledAgent, type FollowSteps, type InstalledAgentWriter } from '../installed-agent-handover';
import { keptFilesMover } from '../../websocket/kept-files-move';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 4n, expires_at_ms: 50_000n };

afterEach((): void => { localStorage.clear(); vi.restoreAllMocks(); });

describe('the role kept across reloads', () => {
  it('is none until something is kept, and reads back what was', () => {
    expect(browserAgentRole()).toBe('none');
    setBrowserAgentRole('writer');
    expect(browserAgentRole()).toBe('writer');
    setBrowserAgentRole('standby');
    expect(browserAgentRole()).toBe('standby');
  });
  it('is none for a value this build does not know, and in a browser that refuses storage', () => {
    expect(browserAgentRole({ getItem: (): string => 'leader', setItem: (): void => undefined })).toBe('none');
    const refuses = (): never => { throw new Error('denied'); };
    const warned: ReturnType<typeof vi.spyOn> = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    expect(browserAgentRole({ getItem: refuses, setItem: refuses })).toBe('none');
    expect((): void => setBrowserAgentRole('writer', { getItem: refuses, setItem: refuses })).not.toThrow();
    expect(warned).toHaveBeenCalledTimes(1);
  });
  it('becomes the writer only for an agent that holds an account', () => {
    const sessions = (open: unknown[], out: unknown[]): unknown => ({ GetSessionsResponse: { sessions: open, signed_out: out } });
    for (const shows of [{ RegisterSuccess: {} }, { ConnectSuccess: {} }, sessions([{ cid: 1n }], []), sessions([], [{ cid: 1n }])]) expect(showsAnAccount(shows)).toBe(true);
    for (const empty of [sessions([], []), { ConnectFailure: {} }, null, 'ConnectSuccess']) expect(showsAnAccount(empty)).toBe(false);
  });
});

interface Followed { writer: InstalledAgentWriter; due: () => void; leave: () => void; log: string[] }
function follow(): Followed {
  const log: string[] = [];
  let due: (() => void) | null = null;
  let left: () => void = (): void => undefined;
  const answer = (who: string) => async (r: InternalServiceRequest): Promise<InternalServiceResponse> => {
    log.push(`${who} ${Object.keys(r)[0]}`);
    return 'ExportAccountRecords' in r
      ? { AccountRecordsExported: { cid: 0n, records: { lease: LEASE, records: [] }, request_id: null } }
      : { AccountRecordsImported: { cid: 0n, lease: LEASE, written: [], request_id: null } };
  };
  const steps: FollowSteps = {
    boundAgent: { request: answer('installed') }, leaseTtlMs: 30_000, mirrorEveryMs: 10_000,
    timer: { set: (run: () => void): unknown => { due = run; return run; }, clear: (): void => { due = null; } },
    onMirror: (result: MirrorResult): void => { log.push('lease' in result ? 'mirrored' : 'failed'); },
    mirroringStopped: (): void => { log.push('stopped'); },
    watchBinding: (_bound: () => void, whenLeft: () => void): (() => void) => { left = whenLeft; return (): void => undefined; },
  };
  // Stand-in: a standby's start is a Web Worker; its requests are the scripted agent's.
  const standby: StandbyAgent = { request: answer('standby'), close: (): void => { log.push('standby closed'); } } as unknown as StandbyAgent;
  return { writer: followInstalledAgent(steps, standby, null), due: (): void => due?.(), leave: (): void => left(), log };
}

describe('a page that opens on the installed agent this browser follows', () => {
  it('mirrors it, and after it is gone waits out the lease the last mirror brought', async () => {
    const f: Followed = follow();
    expect(f.writer.mirroring()).toBe(true);
    f.due();
    await vi.waitFor((): void => expect(f.log).toContain('mirrored'));
    expect(f.log).toEqual(['installed ExportAccountRecords', 'standby ImportAccountRecords', 'mirrored']);
    const slept: number[] = [];
    await f.writer.release({ now: (): number => 20_000, sleep: async (ms: number): Promise<void> => { slept.push(ms); } });
    expect(slept).toEqual([30_000]);
    expect(f.log.slice(-2)).toEqual(['stopped', 'standby closed']);
  });
});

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

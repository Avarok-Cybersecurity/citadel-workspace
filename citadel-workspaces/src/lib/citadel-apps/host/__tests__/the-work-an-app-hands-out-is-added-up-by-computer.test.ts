import { describe, expect, it } from 'vitest';
import { LIMIT_WORK, LIMIT_WORK_RATE, WORK_MAX_HOSTS, WORK_MAX_OPEN, WORK_MAX_PER_S, WORK_MAX_UNITS } from '../../sdk/generated/AbiConstants';
import type { WorkHost } from '../../sdk/generated/WorkHost';
import type { WorkStep } from '../../sdk/generated/WorkStep';
import type { WorkUnit } from '../../sdk/generated/WorkUnit';
import type { PortAnswer } from '../ports';
import { WorkLedger, type HostWork, type Work } from '../work-ledger';
import { ManualClock } from './fakes';

const ADA: WorkHost = { member: { username: 'ada' } };
const BOB: WorkHost = { member: { username: 'bob' } };
const sent = (to: WorkHost, bytes: number = 10): WorkStep => ({ sent: { to, bytes } });
const back = (bytes: number = 5): WorkStep => ({ back: { bytes } });
const range = (n: number, from: number = 0): readonly number[] => Array.from({ length: n }, (_: unknown, i: number): number => from + i);

class Rig {
  readonly clock: ManualClock = new ManualClock();
  readonly ledger: WorkLedger = new WorkLedger((): number => this.clock.now());
  /** Reports `step` of each of `ids`, a second after the last report. */
  say(step: WorkStep, ...ids: readonly number[]): PortAnswer<null> { this.clock.advance(1000); return this.ledger.report(ids.map((id: number): WorkUnit => ({ id, step }))); }
  get work(): Work { const work: Work | null = this.ledger.read(); if (work === null) throw new Error('nothing was reported'); return work; }
  host(key: string): HostWork { const host: HostWork | undefined = this.work.hosts.find((h: HostWork): boolean => h.key === key); if (host === undefined) throw new Error(`no ${key}`); return host; }
}

describe('the work an app hands to other computers', () => {
  it('is not known of an app that never reported any', () => { expect(new Rig().ledger.read()).toBeNull(); });

  it('goes from waiting to sent, back and checked, and is added up by computer', () => {
    const rig: Rig = new Rig();
    rig.say('waiting', 1, 2, 3, 4);
    expect(rig.work).toEqual({ waiting: 4, here: 0, hosts: [] });
    rig.say(sent(ADA), 1, 2);
    rig.say(sent('server', 7), 3);
    rig.say(back(), 1, 2);
    rig.say({ checked: { right: true } }, 1);
    rig.say({ checked: { right: false } }, 2);
    rig.say('here', 4);
    expect([rig.work.waiting, rig.work.here]).toEqual([0, 1]);
    expect(rig.host('member:ada')).toEqual({ key: 'member:ada', username: 'ada', running: 0, stopping: 0, done: 2, checked: 2, wrong: 1, lost: 0, taken: 0, sent: 20, received: 10, busyMs: 2000, awayForMs: null });
    expect(rig.host('server')).toMatchObject({ username: null, running: 1, done: 0, sent: 7, busyMs: 4000 });
  });

  it('counts a computer once however many units it holds at a time, and not while it holds none', () => {
    const rig: Rig = new Rig();
    rig.say(sent(ADA), 1, 2, 3);
    rig.say(back(), 1);
    rig.say(back(), 2, 3);
    rig.clock.advance(60_000);
    expect(rig.host('member:ada').busyMs).toBe(2000);
    rig.say(sent(ADA), 4);
    rig.clock.advance(500);
    expect(rig.host('member:ada').busyMs).toBe(2500);
  });

  it('that is lost waits to be sent again, and its computer is away until it works again', () => {
    const rig: Rig = new Rig();
    rig.say(sent(ADA), 1);
    rig.say('lost', 1);
    rig.clock.advance(300);
    expect(rig.host('member:ada')).toMatchObject({ running: 0, done: 0, lost: 1, awayForMs: 300 });
    expect(rig.work.waiting).toBe(1);
    rig.say(sent(BOB), 1);
    rig.say(back(), 1);
    expect(rig.host('member:bob').done).toBe(1);
    rig.say(sent(ADA), 2);
    expect(rig.host('member:ada').awayForMs).toBeNull();
  });

  it('is taken back from one computer once, and is done here', () => {
    const rig: Rig = new Rig();
    rig.say(sent(ADA), 1, 2);
    rig.say(sent(BOB), 3);
    expect([rig.ledger.take('member:ada'), rig.ledger.take('member:ada'), rig.ledger.take('member:carol')]).toEqual([[1, 2], [], []]);
    expect(rig.host('member:ada')).toMatchObject({ running: 2, stopping: 2 });
    rig.say('here', 1);
    // Its answer was quicker than the stop.
    rig.say(back(), 2);
    expect(rig.host('member:ada')).toMatchObject({ running: 0, stopping: 0, taken: 1, done: 1, awayForMs: null });
    expect([rig.host('member:bob').running, rig.work.here]).toEqual([1, 1]);
  });

  it('takes no step that does not follow from the last', () => {
    const rig: Rig = new Rig();
    rig.say(back(), 1);
    rig.say('lost', 1);
    rig.say({ checked: { right: true } }, 1);
    expect(rig.work).toEqual({ waiting: 0, here: 0, hosts: [] });
    rig.say(sent(ADA), 1);
    rig.say(sent(BOB), 1);
    rig.say('waiting', 1);
    rig.say({ checked: { right: true } }, 1);
    rig.say(back(), 1);
    rig.say(back(), 1);
    rig.say('here', 1);
    expect(rig.work).toMatchObject({ waiting: 0, here: 0 });
    expect(rig.work.hosts).toHaveLength(1);
    expect(rig.host('member:ada')).toMatchObject({ running: 0, done: 1, checked: 0 });
  });

  it('is refused whole over a bound, and changes nothing', () => {
    const rig: Rig = new Rig();
    const refused: PortAnswer<null> = { refused: { limit: LIMIT_WORK } };
    expect(rig.say('waiting', ...range(WORK_MAX_UNITS + 1))).toEqual(refused);
    expect(rig.say(sent({ member: { username: '' } }), 1)).toEqual(refused);
    expect(rig.say(sent({ member: { username: 'a'.repeat(129) } }), 1)).toEqual(refused);
    expect(rig.ledger.read()).toBeNull();
    for (const i of range(WORK_MAX_HOSTS)) expect(rig.say(sent({ member: { username: `m${i}` } }), i)).toEqual({ ok: null });
    expect(rig.say(sent(ADA), 999)).toEqual(refused);
    for (const i of range((WORK_MAX_OPEN - WORK_MAX_HOSTS) / 64)) rig.say('waiting', ...range(64, 1000 + 64 * i));
    expect(rig.say('waiting', 999_999)).toEqual(refused);
    expect(rig.work.waiting).toBe(WORK_MAX_OPEN - WORK_MAX_HOSTS);
  });

  it('is reported so many times a second and no more', () => {
    const rig: Rig = new Rig();
    for (const i of range(WORK_MAX_PER_S)) expect(rig.ledger.report([{ id: i, step: 'waiting' }])).toEqual({ ok: null });
    expect(rig.ledger.report([])).toEqual({ refused: { limit: LIMIT_WORK_RATE } });
  });

  it('keeps no more answers to be checked than it may, and they stay done', () => {
    const rig: Rig = new Rig();
    for (const i of range(WORK_MAX_OPEN / WORK_MAX_UNITS + 1)) { rig.say(sent(ADA), ...range(WORK_MAX_UNITS, i * WORK_MAX_UNITS)); rig.say(back(), ...range(WORK_MAX_UNITS, i * WORK_MAX_UNITS)); }
    rig.say({ checked: { right: true } }, 0, WORK_MAX_OPEN);
    expect(rig.host('member:ada')).toMatchObject({ done: WORK_MAX_OPEN + WORK_MAX_UNITS, checked: 1 });
  });
});

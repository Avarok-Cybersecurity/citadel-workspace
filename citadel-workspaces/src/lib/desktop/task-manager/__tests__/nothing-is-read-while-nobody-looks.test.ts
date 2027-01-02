import { describe, expect, it } from 'vitest';
import type { BooleanSignal } from '@/lib/browser-signals';
import { ANSWERS_WITHIN_MS, sample, type Sampler } from '../sampler';
import type { Pace } from '../view-state';

interface Waiting { readonly at: number; readonly run: () => void }
/** A clock turned by hand: what waits on it, and how much of it there is. */
class Clock {
  at: number = 0;
  private waiting: Waiting[] = [];
  readonly after = (ms: number, run: () => void): (() => void) => { const one: Waiting = { at: this.at + ms, run }; this.waiting.push(one); return (): void => { this.waiting = this.waiting.filter((w) => w !== one); }; };
  get timers(): number { return this.waiting.length; }
  async to(at: number): Promise<void> {
    for (;;) {
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      const next: Waiting | undefined = [...this.waiting].sort((a, b) => a.at - b.at)[0];
      if (next === undefined || next.at > at) break;
      this.waiting = this.waiting.filter((w) => w !== next);
      this.at = next.at;
      next.run();
    }
    this.at = at;
  }
}
class Seen implements BooleanSignal {
  private told: () => void = (): void => undefined;
  constructor(private on: boolean) {}
  readonly read = (): boolean => this.on;
  readonly subscribe = (told: () => void): (() => void) => { this.told = told; return (): void => { this.told = (): void => undefined; }; };
  set(on: boolean): void { this.on = on; this.told(); }
}

interface Setting { clock: Clock; seen: Seen; asked: () => number; said: (number | undefined)[]; sampler: Sampler; pace: (to: Pace) => void }
function standing(on: boolean, answer: (n: number) => Promise<number> = async (n: number): Promise<number> => n): Setting {
  const [clock, seen, said]: [Clock, Seen, (number | undefined)[]] = [new Clock(), new Seen(on), []];
  let [n, pace]: [number, Pace] = [0, 1];
  const sampler: Sampler = sample<{ n: number }>({ ports: { now: () => clock.at, after: clock.after }, sources: { n: () => answer(++n) }, shown: seen, pace: () => pace, say: (_at, known) => said.push(known.n) });
  return { clock, seen, asked: () => n, said, sampler, pace: (to: Pace): void => { pace = to; sampler.changed(); } };
}

describe('the one timer', () => {
  it('asks once a second, tells once a round, and is never more than one', async () => {
    const s: Setting = standing(true);
    await s.clock.to(ANSWERS_WITHIN_MS);
    expect(s.said).toEqual([1]);
    for (let ms: number = 300; ms <= 3250; ms += 50) { await s.clock.to(ms); expect(s.clock.timers).toBe(1); }
    expect(s.said).toEqual([1, 2, 3, 4]);
  });
  it('is not there while the window is not seen, closed or paused', async () => {
    const s: Setting = standing(false);
    await s.clock.to(5000);
    expect([s.asked(), s.clock.timers]).toEqual([0, 0]);
    s.seen.set(true);
    await s.clock.to(5300);
    expect(s.said).toHaveLength(1);
    s.seen.set(false);
    expect(s.clock.timers).toBe(0);
    s.seen.set(true);
    s.pace(null);
    expect(s.clock.timers).toBe(0);
    s.pace(5);
    await s.clock.to(5600);
    const before: number = s.asked();
    await s.clock.to(10_200);
    expect(s.asked()).toBe(before);
    s.sampler.stop();
    expect(s.clock.timers).toBe(0);
  });
  it('does not ask again what has not answered, and tells it when it has', async () => {
    let answers: (n: number) => void = () => undefined;
    const s: Setting = standing(true, () => new Promise((done) => { answers = done; }));
    await s.clock.to(3400);
    expect([s.asked(), s.said]).toEqual([1, [undefined, undefined, undefined, undefined]]);
    answers(9);
    await s.clock.to(4300);
    expect(s.said.at(-1)).toBe(9);
  });
});

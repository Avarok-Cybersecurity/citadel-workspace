import { describe, expect, it } from 'vitest';
import { watchForSilence, type SilenceTiming, type SilenceWatch } from '../installed-agent-silence';
import type { LoopbackProbe } from '../transport-choice';

const TIMING: SilenceTiming = { tickMs: 5_000, askAfter: 1, dialAfter: 4, silentDials: 2 };

interface Seen { asked: number; dials: number; lost: number; ticking: boolean }

interface Watched { watch: SilenceWatch; seen: Seen; ticks(n: number): Promise<void> }

function page(dial: () => LoopbackProbe | Promise<LoopbackProbe>, answers: boolean = false): Watched {
  const seen: Seen = { asked: 0, dials: 0, lost: 0, ticking: false };
  let run: () => void = () => undefined;
  const watch: SilenceWatch = watchForSilence({
    timing: TIMING,
    every: (_ms, tick) => { run = tick; seen.ticking = true; return () => { seen.ticking = false; }; },
    ask: () => { seen.asked += 1; if (answers) watch.heard(); },
    dial: async () => { seen.dials += 1; return dial(); },
    lost: () => { seen.lost += 1; },
  });
  const ticks = async (n: number): Promise<void> => {
    for (let i: number = 0; i < n && seen.ticking; i += 1) { run(); await new Promise((r) => { setTimeout(r, 0); }); }
  };
  return { watch, seen, ticks };
}

describe('an installed agent the page is on', () => {
  it('is given up once it answers neither a request nor two new dials', async () => {
    const p: Watched = page(() => 'silent');
    await p.ticks(4);
    expect(p.seen).toEqual({ asked: 1, dials: 1, lost: 0, ticking: true });
    await p.ticks(1);
    expect(p.seen).toEqual({ asked: 1, dials: 2, lost: 1, ticking: false });
  });

  it('stays while it answers, and is not dialled', async () => {
    const p: Watched = page(() => 'silent', true);
    await p.ticks(50);
    expect(p.seen).toMatchObject({ dials: 0, lost: 0 });
    expect(p.seen.asked).toBeGreaterThan(5);
  });

  it('stays while it is busy and still takes a new connection', async () => {
    const p: Watched = page(() => 'answers');
    await p.ticks(50);
    expect(p.seen.lost).toBe(0);
  });

  it.each<LoopbackProbe>(['not-allowed-here', 'permission-not-asked', 'not-yours'])('stays where the dial says %s, which is no silence', async (result) => {
    const p: Watched = page(() => result);
    await p.ticks(50);
    expect(p.seen.lost).toBe(0);
  });

  it('stays when it is heard while the dial is out', async () => {
    let answer: (r: LoopbackProbe) => void = () => undefined;
    const p: Watched = page(() => new Promise<LoopbackProbe>((r) => { answer = r; }));
    await p.ticks(5);
    p.watch.heard();
    answer('silent');
    await p.ticks(3);
    expect(p.seen).toMatchObject({ dials: 1, lost: 0 });
  });

  it('is watched no longer once the page has left it', async () => {
    const p: Watched = page(() => 'silent');
    await p.ticks(4);
    p.watch.stop();
    await p.ticks(5);
    expect(p.seen).toMatchObject({ lost: 0, ticking: false });
  });
});

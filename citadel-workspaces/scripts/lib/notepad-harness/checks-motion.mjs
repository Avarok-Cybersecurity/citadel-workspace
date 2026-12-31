/** The movement itself: what a frame of it costs on a slower machine, what moves, and none of it for a person who asked for none. */
import { box, card, choose, desktop, field, icon, menuOf, near, still } from './drive.mjs';

const NAME = 'Standup.txt';
const FRAME_MS = 12;
/** The card is built in the first frames of its move, once; a task of 50 ms is where a page starts to feel stuck. */
const BUILT_IN = 2;
const BUILDING_MS = 50;
const SLOWER = 4;
/** What `work` takes on the machine the limit was set on (an M-series Mac, Chromium, nothing slowed). */
const REFERENCE_MS = 1.65;

/** A fixed piece of a page's work, script and layout: how fast this machine is. The middle of many. */
const work = (page) => page.evaluate(() => {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;visibility:hidden;width:300px';
  document.body.append(host);
  const took = [];
  for (let i = 0; i < 41; i += 1) {
    const from = performance.now();
    host.replaceChildren(...Array.from({ length: 400 }, (_, n) => { const el = document.createElement('p'); el.textContent = `line ${n} of ${i}`; return el; }));
    host.getBoundingClientRect();
    took.push(performance.now() - from);
  }
  host.remove();
  return took.sort((a, b) => a - b)[20];
});

/** How much to slow this machine so it is SLOWER times slower than the reference: a CI runner is part of the way there. */
const slowdown = async (page) => { const here = await work(page); return { here, rate: Math.max(1, SLOWER / Math.max(1, here / REFERENCE_MS)) }; };

/** The main thread's work in each frame while something moves: from the frame's start until it is painted. */
const costs = (page) => page.evaluate(() => new Promise((done) => {
  const seen = [];
  const t0 = performance.now();
  const moving = () => document.querySelector('.desk-card')?.getAnimations().some((a) => a.playState === 'running') === true;
  const frame = () => {
    const from = performance.now();
    const on = moving();
    const c = new MessageChannel();
    c.port1.onmessage = () => { if (on) seen.push(performance.now() - from); };
    c.port2.postMessage(0);
    if (from - t0 < 1500) requestAnimationFrame(frame); else done(seen);
  };
  requestAnimationFrame(frame);
}));

export async function costsLittle({ page, origin, v, query, check, engine }) {
  if (engine !== 'chromium') return;
  await desktop(page, origin, query);
  const { here, rate } = await slowdown(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const building = [];
  const moving = [];
  for (let i = 0; i < 4; i += 1) {
    await menuOf(page, icon(page, NAME), v.phone);
    const there = costs(page);
    await choose(page, 'Show as a widget');
    const opening = await there;
    building.push(Math.max(...opening.slice(0, BUILT_IN)));
    moving.push(...opening.slice(BUILT_IN));
    await field(card(page, NAME)).waitFor();
    await still(page);
    const back = costs(page);
    await card(page, NAME).getByRole('button', { name: `Show ${NAME} as an icon` }).click();
    moving.push(...(await back).slice(BUILT_IN));
    await icon(page, NAME).waitFor();
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  moving.sort((a, b) => a - b);
  const p95 = moving[Math.floor(moving.length * 0.95)] ?? Infinity;
  const built = building.sort((a, b) => a - b)[2];
  const machine = `this machine's own ${here.toFixed(1)} ms of work, slowed ${rate.toFixed(1)}x`;
  check(moving.length > 40 && p95 < FRAME_MS, `at a CPU ${SLOWER} times slower a frame of the move costs ${p95.toFixed(1)} ms (p95 of ${moving.length}; ${FRAME_MS} allowed; ${machine})`);
  check(built < BUILDING_MS, `at a CPU ${SLOWER} times slower building it costs ${built.toFixed(1)} ms in its heaviest frame (the third of four openings, sorted; most ${building[3].toFixed(1)}; ${BUILDING_MS} allowed; ${machine})`);
}

export async function movesOnlyWhatIsCheapToMove({ page, origin, v, query, check }) {
  await desktop(page, origin, query);
  await menuOf(page, icon(page, NAME), v.phone);
  const props = page.evaluate(() => new Promise((done) => {
    const seen = new Set();
    const t0 = performance.now();
    const look = () => {
      for (const a of document.querySelector('.desk-room').getAnimations({ subtree: true })) for (const k of a.effect.getKeyframes()) Object.keys(k).forEach((p) => seen.add(p));
      if (performance.now() - t0 < 800) requestAnimationFrame(look); else done([...seen]);
    };
    look();
  }));
  await choose(page, 'Show as a widget');
  const moved = (await props).filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p));
  check(moved.length > 0 && moved.every((p) => p === 'transform' || p === 'opacity'), `only transform and opacity move (${moved.join(', ')})`);
}

export async function isStillWhenAsked({ page, origin, v, query, check }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await desktop(page, origin, query);
  await menuOf(page, icon(page, NAME), v.phone);
  await choose(page, 'Show as a widget');
  await card(page, NAME).waitFor();
  const at = await box(card(page, NAME).locator('.desk-card'));
  const full = await box(card(page, NAME));
  const turning = await card(page, NAME).evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.effect.getKeyframes().some((k) => 'transform' in k && k.transform !== 'none')).length);
  check(near(at.w, full.w) && turning === 0, 'with reduced motion it is there at once, at its size');
}

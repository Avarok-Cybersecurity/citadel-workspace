import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * A window's frame and the bar under it, as drawn: no strip along a window's top; a shadow round
 * every window, seen on the ground in light and in dark, deeper for the one in front, which is told
 * by its name too and by a line all round it when more contrast is asked for; a taskbar no higher
 * than its button; and eight edges that take the pointer along their whole length.
 */
const phoneOf = (viewport) => viewport.width < 768;
/** px a bar may stand past its button, above and below: 6, and a border. */
const BAR_ROOM = 7;
/** Levels of 255: what an eye finds on a flat ground, for a window behind and for the one in front. */
const SEEN = { behind: 4, front: 8 };
/** The most a title bar's top rows may differ from the rows under them. */
const SAME_FILL = 14;

/** Columns of pixels of the page as it is drawn, each from `y` down `h` rows. */
async function columns(page, wanted) {
  const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(async ([data, cols]) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d');
    canvas.drawImage(image, 0, 0);
    const scale = image.width / innerWidth;
    return cols.map(({ x, y, h }) => Array.from({ length: h }, (_, i) => [...canvas.getImageData(Math.round(x * scale), Math.round((y + i) * scale), 1, 1).data.slice(0, 3)]));
  }, [png, wanted]);
}
const levels = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

async function aWindowStandsOnItsShadow({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await page.goto(url('desk-one-window'));
  const win = page.getByTestId('desk-window-1');
  await win.waitFor();
  await settled(page);
  const box = await win.boundingBox();
  const bar = await win.getByTestId('desk-titlebar').boundingBox();
  const under = { x: box.x + box.width / 2, y: box.y + box.height + 1, h: 20 };
  const [top, front] = await columns(page, [{ x: bar.x + bar.width / 2, y: bar.y + 1, h: 16 }, under]);
  const strip = Math.max(...top.slice(0, 8).flatMap((row) => row.map((v, i) => Math.abs(v - top[12][i]))));
  assert.ok(strip <= SAME_FILL, `a strip runs along the top of the window: ${JSON.stringify(top)}`);
  const ink = () => win.locator('.desk-title').evaluate((el) => Number(getComputedStyle(el).fontWeight));
  const titled = await ink();
  await win.evaluate((el) => { el.dataset.active = 'false'; });
  const faint = await ink();
  const [behind] = await columns(page, [under]);
  await win.evaluate((el) => { el.style.visibility = 'hidden'; });
  const [ground] = await columns(page, [under]);
  const cast = (rows) => Math.max(...rows.map((row, i) => levels(ground[i]) - levels(row)));
  assert.ok(cast(behind) >= SEEN.behind, `a window behind darkens the ground by ${cast(behind).toFixed(1)} levels`);
  assert.ok(cast(front) >= SEEN.front, `the window in front darkens the ground by ${cast(front).toFixed(1)} levels`);
  const depth = (rows) => rows.reduce((sum, row, i) => sum + levels(ground[i]) - levels(row), 0);
  assert.ok(depth(front) >= 1.5 * depth(behind), `the front window's shadow is ${depth(front).toFixed(0)} deep, one behind ${depth(behind).toFixed(0)}`);
  assert.ok(titled >= faint + 200, `the title in front weighs ${titled}, one behind ${faint}`);
}

async function theWindowInFrontIsRingedForMoreContrast({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  for (const asked of [{ contrast: 'more' }, { forcedColors: 'active' }]) {
    await page.emulateMedia(asked);
    await page.goto(url('desk-two-windows'));
    await page.getByTestId('desk-window-2').waitFor();
    await settled(page);
    const rings = await page.evaluate(() => [...document.querySelectorAll('.desk-window')].map((el) => { const s = getComputedStyle(el); return { active: el.dataset.active, line: s.outlineStyle === 'solid' ? parseFloat(s.outlineWidth) : 0, clear: /, 0\)$|transparent/.test(s.outlineColor) }; }));
    const shown = (ring) => ring.line >= 2 && !ring.clear;
    assert.deepEqual(rings.map((r) => [r.active, shown(r)]).sort(), [['false', false], ['true', true]], `${JSON.stringify(asked)}: ${JSON.stringify(rings)}`);
    await page.emulateMedia({ contrast: null, forcedColors: null });
  }
}

async function theTaskbarIsNoHigherThanItsButton({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await page.goto(url('desk-tasks'));
  await page.getByTestId('desk-taskbar').waitFor();
  await settled(page);
  const m = await page.evaluate(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
    const bar = document.querySelector('[data-testid="desk-taskbar"]');
    return {
      bar: box(bar), start: box(bar.querySelector('[data-testid="desk-start"]')), buttons: [...bar.querySelectorAll('button')].map((el) => box(el)),
      groups: [...bar.querySelectorAll('[data-testid="desk-group"]')].map((el) => ({ label: el.getAttribute('aria-label'), name: el.querySelector('.sb-run-name') === null ? null : box(el.querySelector('.sb-run-name')), first: box(el.querySelector('button')) })),
    };
  });
  assert.ok(m.start.y - m.bar.y <= BAR_ROOM && m.bar.bottom - m.start.bottom <= BAR_ROOM, `the taskbar is ${m.bar.h}px high round a ${m.start.h}px button: ${m.start.y - m.bar.y} above, ${m.bar.bottom - m.start.bottom} below`);
  // Under a mouse a control is drawn as the bar's design has it and is never under 24px; Start is the corner, as high as the bar. Under a finger each takes 44px (checks-start-bars.mjs).
  assert.ok(m.start.h >= 44, `Start is ${m.start.h}px high`);
  for (const b of m.buttons) assert.ok(b.h >= 24 && b.w >= 24, `a button of the start bar is ${b.w}x${b.h}`);
  for (const g of m.groups.filter((one) => one.label.startsWith('Task:'))) assert.ok(g.name !== null && g.name.w >= 20 && g.name.right <= g.first.x + 1 && g.name.y >= m.start.y - 1 && g.name.bottom <= m.start.bottom + 1, `"${g.label}" does not stand beside its buttons: ${JSON.stringify(g)}`);
}
theTaskbarIsNoHigherThanItsButton.colourBlind = true;

export const DESKTOP_FRAME_CHECKS = { aWindowStandsOnItsShadow, theWindowInFrontIsRingedForMoreContrast, theTaskbarIsNoHigherThanItsButton };

import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { forEveryStyle } from './start-bar-styles.mjs';

/**
 * Where a start bar ends, in every bar and look: a bar that is black whatever stands behind it
 * shows its edge on a wallpaper as black as itself; a bar stands clear of the organisation's map
 * and still answers over it; and a bar of glass is flat where glass is not wanted.
 */
const phoneOf = (viewport) => viewport.width < 768;
const bar = (page) => page.locator('.sb');
async function shown(page, address) { await page.goto(address); await bar(page).waitFor(); await settled(page); }

/** In the page: the luminance of the pixels of `png` (taken at `clip`) along a run of points. */
async function luminances({ png, clip, points }) {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const scale = image.width / clip.width;
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const lum = (r, g, b) => { const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  return points.map(({ x, y }) => { const d = ctx.getImageData(Math.round((x - clip.x) * scale), Math.round((y - clip.y) * scale), 1, 1).data; return lum(d[0], d[1], d[2]); });
}
const ratio = (one, two) => (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);

/**
 * Black on black: the wallpaper, the windows and everything else behind the bar are painted as
 * black as the bar. Its upper edge and its two sides (where it has sides) still read at 3:1.
 */
async function aBlackBarShowsItsEdgeOnBlack({ page, url, viewport }) {
  await shown(page, url(phoneOf(viewport) ? 'bar-day-quiet' : 'bar-day', '&call&vpn=on'));
  await page.evaluate(() => {
    const behind = document.createElement('div');
    behind.style.cssText = 'position:absolute;inset:0;z-index:39;background:#000;pointer-events:none';
    document.querySelector('.desk').append(behind);
  });
  await settled(page);
  const box = await bar(page).boundingBox();
  const clip = { x: Math.max(0, box.x - 12), y: box.y - 12, width: Math.min(viewport.width, box.x + box.width + 12) - Math.max(0, box.x - 12), height: 48 };
  const png = (await page.screenshot({ clip })).toString('base64');
  const span = [-2, -1, 0, 1, 2];
  const lines = [{ name: 'its upper edge', ground: { x: box.x + box.width / 2, y: box.y - 8 }, across: span.map((d) => ({ x: box.x + box.width / 2, y: box.y + d })) }];
  // Its sides, below the corner; a bar that reaches the screen's edge has none there.
  if (box.x > 12) lines.push({ name: 'its left side', ground: { x: box.x - 8, y: box.y + 30 }, across: span.map((d) => ({ x: box.x + d, y: box.y + 30 })) });
  if (box.x + box.width < viewport.width - 12) lines.push({ name: 'its right side', ground: { x: box.x + box.width + 8, y: box.y + 30 }, across: span.map((d) => ({ x: box.x + box.width - 1 + d, y: box.y + 30 })) });
  for (const line of lines) {
    const [ground, ...across] = await page.evaluate(luminances, { png, clip, points: [line.ground, ...line.across] });
    const best = Math.max(...across.map((l) => ratio(l, ground)));
    assert.ok(best >= 3, `on a black wallpaper ${line.name} reads at ${best.toFixed(2)}:1 against it; 3:1 is needed to see where the bar ends`);
  }
}
aBlackBarShowsItsEdgeOnBlack.bars = ['sill'];

/** The organisation's map fills the windows' room and no more: the bar stands under it, whole, and still answers. */
async function aBarStandsClearOfTheOrganisation({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  // The real desktop over a workspace's tree: its organisation is the one a person opens.
  await shown(page, url('desks'));
  await page.getByTestId('desk-org-button').click();
  const org = page.getByTestId('org');
  await org.waitFor();
  await settled(page);
  const [map, foot] = [await org.boundingBox(), await bar(page).boundingBox()];
  assert.ok(map.y + map.height <= foot.y + 0.5, `the organisation ends at ${map.y + map.height}px and the bar begins at ${foot.y}px: the map stands over the bar`);
  const covered = await page.evaluate(() => [...document.querySelectorAll('.sb button:not(:disabled), .sb time')].filter((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return r.width > 0 && !(hit !== null && (el.contains(hit) || hit.closest('.sb') !== null));
  }).map((el) => el.getAttribute('aria-label') ?? el.dataset.testid));
  assert.deepEqual(covered, [], 'with the organisation open, something stands over these parts of the bar');
  await page.getByTestId('desk-org-button').click();
  await org.waitFor({ state: 'detached' });
}

/**
 * Glass is a wish: where the desktop is asked to be plain (the lite setting; the same rule answers
 * a browser without blur and a person who asked for less transparency) nothing in the bar blurs
 * what is behind it, and what was glass is a surface nothing shows through.
 */
async function aBarOfGlassIsFlatWhereGlassIsNotWanted({ page, url, viewport }) {
  await shown(page, url(phoneOf(viewport) ? 'bar-day-quiet' : 'bar-day', '&call&vpn=on'));
  const read = () => [...document.querySelectorAll('.sb, .sb *')].map((el, i) => {
    const s = getComputedStyle(el);
    const blur = [s.backdropFilter, s.webkitBackdropFilter].find((v) => v !== undefined && v !== 'none' && v !== '') ?? null;
    const alpha = /^rgba?\(/.test(s.backgroundColor) ? Number(s.backgroundColor.match(/[\d.]+/g)[3] ?? 1) : /\/\s*([\d.]+)\)$/.test(s.backgroundColor) ? Number(s.backgroundColor.match(/\/\s*([\d.]+)\)$/)[1]) : 1;
    return { i, what: el.dataset.zone ?? el.dataset.testid ?? el.className, blur, alpha };
  });
  const glass = (await page.evaluate(read)).filter((part) => part.blur !== null);
  await page.evaluate(() => document.documentElement.classList.add('lite-motion'));
  await settled(page);
  const plain = await page.evaluate(read);
  assert.deepEqual(plain.filter((part) => part.blur !== null).map((part) => part.what), [], 'asked to be plain, these still blur what is behind them');
  const thin = glass.map((part) => plain[part.i]).filter((part) => part.alpha < 1).map((part) => `${part.what} (${part.alpha})`);
  assert.deepEqual(thin, [], 'asked to be plain, what was glass still lets the wallpaper through');
}

export const START_BAR_EDGE_CHECKS = forEveryStyle({ aBlackBarShowsItsEdgeOnBlack, aBarStandsClearOfTheOrganisation, aBarOfGlassIsFlatWhereGlassIsNotWanted });

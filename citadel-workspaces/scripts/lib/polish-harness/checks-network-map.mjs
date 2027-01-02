import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

/**
 * Settings → Network's map of this device's connections and the details its cards open
 * (scenarios-network-map). In every state the card draws, the page never scrolls sideways, no two
 * figures or list cells overlap, every card of the graph is inside the canvas (on a phone once its
 * fit button is pressed; it opens on this device, whole, with words of 11px or more), its tags cover
 * none of its words, and no rate caption or failed link's cross covers it. Each kind's details fit
 * the screen (a sheet on the bottom edge of a phone), scroll no way but down, have 44px controls
 * under a finger, close on Escape and give focus back to the card. A wheel, or a finger dragged up,
 * over the graph scrolls the page; a finger dragged sideways moves the graph and two zoom it. axe
 * finds nothing serious.
 */
const PHONE = 768;
const TOUCH_TARGET = 44;
const FOCUS_RETURNS_MS = 1_000;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const STATES = ['network-map', 'network-map-uncounted', 'network-map-alone', 'network-map-stale'];
/** A card of each kind, by how its spoken name begins, and something its details must draw. */
const KINDS = [['This Mac', 'node-volunteer-settings'], ['Sam,', 'node-paths'], ['Workspace server', 'np-server-paths'], ['Avarok relay 1', 'node-carries'], ['Office TURN', 'node-turn-server'], ['Jordan', 'node-volunteer-settings']];
/** Drawn at their own size, with a 44px row or .tap-floor around them; a hidden twin input is nobody's control. */
const DRAWN_AT_THEIR_SIZE = '[role="switch"], [role="radio"], [role="checkbox"], [aria-hidden="true"], [data-testid="np-relay-address"]';

const openMap = async (page, url, scenario) => {
  await page.goto(url(scenario));
  await page.getByTestId('np-canvas').waitFor();
  await page.locator('.react-flow__node').first().waitFor();
  // The second snapshot brings the rates, and with them the captions; one that counts nothing never does.
  if (scenario === 'network-map' || scenario === 'network-map-alone') await page.getByTestId('map-figure-down').getByText(/bps/).waitFor();
  await settled(page);
};

const openDetails = async (page, [name, drawn]) => {
  const card = page.locator(`.react-flow__node[aria-label^="${name}"]`);
  await card.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('node-dialog');
  await dialog.getByTestId(drawn).waitFor();
  await settled(page);
  return { card, dialog };
};

/** What a phone's map opens on: this device's card whole, its words 11px or more. */
const openingOnAPhone = () => {
  const canvas = document.querySelector('[data-testid="np-canvas"]').getBoundingClientRect();
  const me = document.querySelector('.react-flow__node[aria-label^="This Mac"]').getBoundingClientRect();
  const zoom = Number(/scale\(([\d.]+)\)/.exec(document.querySelector('.react-flow__viewport').style.transform)[1]);
  const sizes = [...document.querySelectorAll('.react-flow__node span')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '')).map((el) => parseFloat(getComputedStyle(el).fontSize) * zoom);
  return { whole: me.left >= canvas.left && me.right <= canvas.right && me.top >= canvas.top && me.bottom <= canvas.bottom, smallest: Math.min(...sizes) };
};

/** Pairs of a row's visible children that overlap by more than a pixel both ways, and children that leave their row. */
const collisions = () => {
  const found = [];
  const shown = (el) => el.getClientRects().length > 0;
  const meet = (a, b, by) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > by && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by;
  const text = (el) => el.textContent.trim().slice(0, 24);
  for (const row of document.querySelectorAll('[data-testid="map-figures"], [data-testid="map-rate-graph"] figcaption, [data-testid^="map-figure-"], [data-testid="map-connection"], [data-testid="map-connection"] > span, [data-testid="node-facts"] dl > div, [data-testid="node-turn-server"] [data-testid="network-turn-row"]')) {
    const kids = [...row.children].filter(shown); const r = row.getBoundingClientRect();
    kids.forEach((k, i) => {
      const a = k.getBoundingClientRect();
      if (a.right > r.right + 1 || a.left < r.left - 1) found.push(`"${text(k)}" leaves its row`);
      for (const other of kids.slice(i + 1)) if (meet(a, other.getBoundingClientRect(), 1)) found.push(`"${text(k)}" and "${text(other)}" overlap`);
    });
  }
  const canvas = document.querySelector('[data-testid="np-canvas"]').getBoundingClientRect();
  const captions = [...document.querySelectorAll('[data-testid="np-edge-caption"]')];
  captions.forEach((one, i) => captions.slice(i + 1).forEach((other) => { if (meet(one.getBoundingClientRect(), other.getBoundingClientRect(), 1)) found.push(`the captions "${text(one)}" and "${text(other)}" overlap`); }));
  const cards = [...document.querySelectorAll('.react-flow__node')];
  for (const card of cards) {
    const c = card.getBoundingClientRect();
    if (c.left < canvas.left - 1 || c.right > canvas.right + 1 || c.top < canvas.top - 1 || c.bottom > canvas.bottom + 1) found.push(`the card "${text(card)}" leaves the map`);
    const words = [...card.querySelectorAll('.truncate, [data-testid="np-relay-address"]')].map((el) => ({ el, b: el.getBoundingClientRect() }));
    for (const tag of card.querySelectorAll('[data-testid="np-node-reach"], [data-testid="np-wt-badge"], [data-testid="np-volunteer-ribbon"]')) for (const { el, b } of words) if (meet(tag.getBoundingClientRect(), b, 1)) found.push(`the tag "${text(tag)}" covers "${text(el)}"`);
    for (const cross of document.querySelectorAll('[data-testid="np-edge-cross"]')) for (const el of [card, ...card.querySelectorAll('[data-testid="np-node-reach"], [data-testid="np-volunteer-ribbon"]')]) if (meet(cross.getBoundingClientRect(), el.getBoundingClientRect(), 1)) found.push(`a failed link's cross covers "${text(el)}"`);
    for (const caption of captions) if (meet(c, caption.getBoundingClientRect(), 1)) found.push(`the caption "${text(caption)}" covers the card "${text(card)}"`);
  }
  return found;
};

const sideways = (testId) => {
  const box = document.querySelector(`[data-testid="${testId}"]`); const doc = document.documentElement;
  return Math.max(doc.scrollWidth - doc.clientWidth, box.scrollWidth - box.clientWidth);
};

async function networkMapFitsItsPage({ page, url, viewport }) {
  for (const scenario of STATES) {
    await openMap(page, url, scenario);
    assert.ok(await page.evaluate(sideways, 'settings-section') <= 1, `${scenario} scrolls sideways`);
    if (viewport.width < PHONE) {
      const opening = await page.evaluate(openingOnAPhone);
      assert.ok(opening.whole && opening.smallest >= 11, `${scenario} opens on a phone as ${JSON.stringify(opening)}`);
      await page.getByTestId('np-fit').click();
      await settled(page);
    }
    assert.deepEqual(await page.evaluate(collisions), [], scenario);
    const graphs = await page.getByTestId('map-rate-graph').count();
    if (graphs > 0) assert.ok(['network-map', 'network-map-alone'].includes(scenario), `${scenario} draws a rate graph it has no rates for`);
    const captions = await page.getByTestId('np-edge-caption').count();
    const expected = viewport.width < PHONE ? 0 : { 'network-map': 3, 'network-map-alone': 1 }[scenario] ?? 0;
    assert.equal(captions, expected, `${scenario} draws ${captions} rates on its lines`);
  }
}

async function networkMapDetailsFit({ page, url, viewport }) {
  for (const kind of KINDS) {
    await openMap(page, url, 'network-map');
    const { card, dialog } = await openDetails(page, kind);
    const box = await dialog.boundingBox();
    assert.ok(box.x >= -0.5 && box.y >= 0 && box.x + box.width <= viewport.width + 0.5 && box.y + box.height <= viewport.height + 0.5, `${kind[0]}: the details ${JSON.stringify(box)} leave the screen`);
    if (viewport.width < PHONE) assert.ok(box.width >= viewport.width - 0.5 && Math.abs(box.y + box.height - viewport.height) <= 1, `${kind[0]}: ${JSON.stringify(box)} is not a sheet on the bottom edge`);
    assert.ok(await page.evaluate(sideways, 'node-dialog') <= 1, `${kind[0]}: the details scroll sideways`);
    assert.deepEqual((await page.evaluate(collisions)).filter((c) => viewport.width >= PHONE || !c.startsWith('the card')), [], kind[0]);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // The dialog library gives the focus back in a task of its own, after the dialog has left the page.
    await page.waitForFunction((el) => el === document.activeElement, await card.elementHandle(), { timeout: FOCUS_RETURNS_MS })
      .catch(() => assert.fail(`${kind[0]}: the focus did not come back to its card`));
  }
}

async function networkMapControlsAre44pxUnderAFinger({ page, url, viewport }) {
  if (viewport.width >= PHONE) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    for (const kind of KINDS) {
      await openMap(phone, url, 'network-map');
      const { dialog } = await openDetails(phone, kind);
      const small = await dialog.evaluate((root, { exempt, floor }) => [...root.querySelectorAll('button, a[href], input, summary, [role="tab"]')]
        .filter((el) => el.getClientRects().length > 0 && !el.matches(exempt))
        .map((el) => ({ what: el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 24), b: el.getBoundingClientRect() }))
        .filter(({ b }) => b.width < floor - 0.5 || b.height < floor - 0.5).map(({ what, b }) => `${what} ${Math.round(b.width)}x${Math.round(b.height)}`), { exempt: DRAWN_AT_THEIR_SIZE, floor: TOUCH_TARGET });
      assert.deepEqual(small, [], `${kind[0]}: under ${TOUCH_TARGET}px`);
    }
    const rows = await phone.getByTestId('map-connection').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    assert.ok(rows.length === 4 && rows.every((h) => h >= TOUCH_TARGET), `the list's rows are ${rows.join(', ')}px`);
  } finally { await context.close(); }
}

async function aWheelOverTheMapScrollsThePage({ page, url, viewport }) {
  if (viewport.width < PHONE) return;
  await openMap(page, url, 'network-map');
  const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => el.style.transform);
  const before = await zoom();
  const canvas = await page.getByTestId('np-canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 30);
  await page.mouse.wheel(0, 240);
  await page.waitForFunction(() => document.querySelector('[data-testid="settings-section"]').scrollTop > 100, undefined, { timeout: 5_000 })
    .catch(() => assert.fail('a wheel over the map did not scroll the page'));
  assert.equal(await zoom(), before, 'a wheel over the map zoomed it');
}
aWheelOverTheMapScrollsThePage.colourBlind = true;

const serious = async (page, where) => {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
  assert.deepEqual(bad, [], `${where}: ${bad.join('; ')}`);
};

async function networkMapPassesAxe({ page, url }) {
  for (const scenario of STATES) { await openMap(page, url, scenario); await serious(page, scenario); }
  for (const kind of KINDS) { await openMap(page, url, 'network-map'); await openDetails(page, kind); await serious(page, kind[0]); }
}

/** Real touches, which only Chromium lets a test make. */
async function aFingerMovesTheMapOrThePage({ page, url, viewport }) {
  if (viewport.width >= PHONE || page.context().browser().browserType().name() !== 'chromium') return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    await openMap(phone, url, 'network-map');
    await phone.getByTestId('np-canvas').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const cdp = await context.newCDPSession(phone);
    const box = await phone.getByTestId('np-canvas').boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const at = () => phone.evaluate(() => { const [, mx, my, zoom] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(document.querySelector('.react-flow__viewport').style.transform).map(Number); return { mx, my, zoom, scrolled: document.querySelector('[data-testid="settings-section"]').scrollTop }; });
    const drag = async (points) => {
      const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await send('touchStart', points(0).slice(0, 1));
      if (points(0).length > 1) await send('touchStart', points(0));
      for (let i = 1; i <= 10; i += 1) await send('touchMove', points(i / 10));
      await send('touchEnd', []);
      await settled(phone);
    };
    const start = await at();
    await drag((t) => [{ x: x - 100 * t, y: y + 20 * t, id: 0 }]);
    const moved = await at();
    assert.ok(moved.mx < start.mx - 60 && moved.scrolled === start.scrolled, `a sideways finger went from ${JSON.stringify(start)} to ${JSON.stringify(moved)}`);
    await drag((t) => [{ x, y: y - 120 * t, id: 0 }]);
    const scrolled = await at();
    assert.ok(scrolled.scrolled > moved.scrolled + 40 && scrolled.my === moved.my && scrolled.mx === moved.mx, `a finger dragged up went from ${JSON.stringify(moved)} to ${JSON.stringify(scrolled)}`);
    await phone.getByTestId('np-canvas').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await drag((t) => [{ x: x - 30 - 60 * t, y, id: 0 }, { x: x + 30 + 60 * t, y, id: 1 }]);
    assert.ok((await at()).zoom > scrolled.zoom * 1.3, `two fingers apart left the zoom at ${(await at()).zoom}`);
  } finally { await context.close(); }
}
aFingerMovesTheMapOrThePage.colourBlind = true;

export const NETWORK_MAP_CHECKS = { networkMapFitsItsPage, networkMapDetailsFit, networkMapControlsAre44pxUnderAFinger, aWheelOverTheMapScrollsThePage, aFingerMovesTheMapOrThePage, networkMapPassesAxe };

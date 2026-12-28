import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

/**
 * The network path dialog, measured by bounding box (scenarios-network-path). It fits the window at
 * every width and nothing in it scrolls sideways. No two things in a path row, the mode line or the
 * header overlap; a wrapped badge landing on the row's title is the defect no viewport check sees.
 * The graph's on-path labels stay inside the canvas, and the minimap covers no card. A call with no
 * relays says why, in view. Every control is 44px under a finger, and axe
 * finds nothing serious once the dialog's animations have settled.
 */
const PHONE = 768;
const TOUCH_TARGET = 44;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SCENARIOS = ['network-path', 'network-path-messaging', 'network-path-pinned-failing', 'network-path-pinned-floor', 'network-path-chosen-left', 'network-path-chosen-kept', 'network-path-floor', 'network-path-slow-relay', 'network-path-older-agent', 'network-path-volunteer', 'network-path-no-policy', 'network-path-relay-ips', 'network-path-webtransport', 'network-path-webtransport-active', 'network-path-direct-call', 'network-path-relays-unavailable'];

const open = async (page, url, scenario) => {
  await page.goto(url(scenario));
  await page.getByTestId('network-path-dialog').waitFor();
  await settled(page);
};

/** Pairs of visible children of one row whose boxes intersect by more than a pixel either way, and children that leave their row. */
const collisions = () => {
  const box = (el) => el.getBoundingClientRect();
  const found = [];
  const one = (id) => document.querySelector(`[data-testid="${id}"]`);
  const rows = [...document.querySelectorAll('[data-testid="np-path-row"] > *, [data-testid="np-summary"] > *, [data-testid="np-server-path"] > *'), one('np-mode-auto')?.parentElement?.parentElement, one('np-peer')?.parentElement]
    .filter((el) => el !== null && el !== undefined);
  for (const row of rows) {
    const kids = [...row.children].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).position !== 'absolute');
    for (let i = 0; i < kids.length; i += 1) for (let j = i + 1; j < kids.length; j += 1) {
      const a = box(kids[i]); const b = box(kids[j]);
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left); const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 1 && y > 1) found.push(`${row.dataset.testid ?? row.parentElement?.dataset.testid}: <${kids[i].tagName.toLowerCase()}> "${kids[i].textContent.slice(0, 20)}" and <${kids[j].tagName.toLowerCase()}> "${kids[j].textContent.slice(0, 20)}" overlap ${Math.round(x)}x${Math.round(y)}`);
    }
    const r = box(row);
    // A row wider than the dialog: on a phone the panel grows with it and the dialog clips it, so no scroll width shows it.
    const dialog = one('network-path-dialog')?.getBoundingClientRect();
    if (dialog !== undefined && (r.right > dialog.right + 1 || r.left < dialog.left - 1)) found.push(`${row.dataset.testid ?? row.parentElement?.dataset.testid}: leaves the dialog`);
    for (const k of kids) { const b = box(k); if (b.right > r.right + 1 || b.left < r.left - 1) found.push(`<${k.tagName.toLowerCase()}> "${k.textContent.slice(0, 20)}" leaves its row`); }
  }
  return found;
};

const fits = () => {
  const d = document.querySelector('[data-testid="network-path-dialog"]').getBoundingClientRect();
  const panel = document.querySelector('[data-testid="np-panel"]');
  const doc = document.documentElement;
  return {
    inside: d.left >= -0.5 && d.top >= -0.5 && d.right <= innerWidth + 0.5 && d.bottom <= innerHeight + 0.5,
    sideways: Math.max(doc.scrollWidth - doc.clientWidth, panel === null ? 0 : panel.scrollWidth - panel.clientWidth),
  };
};

/** On-path labels drawn over the graph, with the canvas they belong to. */
const labelsOutsideTheCanvas = () => {
  const c = document.querySelector('[data-testid="np-canvas"]').getBoundingClientRect();
  return [...document.querySelectorAll('[data-testid="np-edge-label"]')].map((l) => ({ t: l.textContent, b: l.getBoundingClientRect() }))
    .filter(({ b }) => b.left < c.left - 1 || b.right > c.right + 1 || b.top < c.top - 1 || b.bottom > c.bottom + 1).map(({ t }) => t);
};

/**
 * Cards the minimap covers once the graph is fitted (live: it hid the workspace server and its NAT
 * tag). A card's box is its own and every descendant's, so a tag drawn outside the card counts.
 */
const cardsUnderTheMinimap = () => {
  const map = document.querySelector('[data-testid="np-canvas"] .react-flow__minimap');
  if (map === null || map.getClientRects().length === 0 || getComputedStyle(map).visibility === 'hidden') return [];
  const m = map.getBoundingClientRect();
  return [...document.querySelectorAll('[data-testid="np-canvas"] .react-flow__node')].filter((card) => [card, ...card.querySelectorAll('*')]
    .map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0)
    .some((b) => Math.min(b.right, m.right) - Math.max(b.left, m.left) > 0.5 && Math.min(b.bottom, m.bottom) - Math.max(b.top, m.top) > 0.5))
    .map((card) => card.getAttribute('aria-label')?.split(',')[0] ?? card.dataset.id);
};

async function networkPathFitsAndNothingCollides({ page, url }) {
  for (const scenario of SCENARIOS) {
    await open(page, url, scenario);
    const f = await page.evaluate(fits);
    assert.ok(f.inside, `${scenario}: the dialog leaves the window`);
    assert.ok(f.sideways <= 1, `${scenario} scrolls sideways by ${f.sideways}px`);
    const found = await page.evaluate(collisions);
    assert.deepEqual(found, [], `${scenario}: ${found.join(' | ')}`);
    const out = await page.evaluate(labelsOutsideTheCanvas);
    assert.deepEqual(out, [], `${scenario}: labels outside the canvas: ${out.join(', ')}`);
    const covered = await page.evaluate(cardsUnderTheMinimap);
    assert.deepEqual(covered, [], `${scenario}: the minimap covers ${covered.join(', ')}`);
    if (scenario === 'network-path-relays-unavailable') {
      const line = page.getByTestId('np-relays');
      assert.match((await line.textContent()) ?? '', /^Relays unavailable: relay list could not be fetched \(timed out 6\d s ago\)$/, `${scenario}: the panel does not say why there are no relays`);
      assert.ok(await line.isVisible(), `${scenario}: the reason is hidden`);
    }
  }
}
networkPathFitsAndNothingCollides.colourBlind = true;

async function networkPathControlsAre44pxUnderAFinger({ page, url, viewport }) {
  if (viewport.width >= PHONE) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true });
  try {
    const touch = await context.newPage();
    for (const scenario of ['network-path', 'network-path-pinned-failing', 'network-path-relay-ips']) {
      await open(touch, url, scenario);
      const small = await touch.evaluate((min) => [...document.querySelectorAll('[data-testid="network-path-dialog"] :is(button, a, summary, [role="tab"])')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width < min || r.height < min)
        .map(({ el, r }) => `${el.tagName.toLowerCase()}[${el.dataset.testid ?? el.getAttribute('aria-label') ?? el.textContent.slice(0, 16)}] ${Math.round(r.width)}x${Math.round(r.height)}`), TOUCH_TARGET);
      assert.deepEqual(small, [], `${scenario}: ${small.join(', ')}`);
    }
  } finally {
    await context.close();
  }
}
networkPathControlsAre44pxUnderAFinger.colourBlind = true;

async function networkPathPassesAxe({ page, url }) {
  const found = [];
  for (const scenario of ['network-path', 'network-path-pinned-failing', 'network-path-no-map', 'network-path-relay-ips', 'network-path-webtransport', 'network-path-webtransport-active', 'network-path-relays-unavailable']) {
    await open(page, url, scenario);
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="network-path-dialog"]').withTags(WCAG).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) found.push(`${scenario}: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`);
  }
  assert.deepEqual(found, [], found.join(' | '));
}

/**
 * The connection to the workspace, as drawn, before and after the session moved onto the relay's
 * WebTransport edge: which transport it says it is connected over, and which path is in use and
 * which the standby. At every width, the phone's included.
 */
async function networkPathNamesTheTransportInUse({ page, url, viewport }) {
  const expected = {
    'network-path-webtransport': { line: 'Connected over WebSocket.', rows: [['c2s_web_socket', 'use'], ['web_transport', 'standby']] },
    'network-path-webtransport-active': { line: 'Connected over WebTransport.', rows: [['web_transport', 'use'], ['c2s_web_socket', 'standby']] },
  };
  for (const [scenario, want] of Object.entries(expected)) {
    await open(page, url, scenario);
    const section = page.getByTestId('np-server-paths');
    await section.scrollIntoViewIfNeeded();
    const where = `${scenario} at ${viewport.width}px`;
    assert.ok(await section.isVisible(), `${where}: the connection to the workspace is not shown`);
    assert.equal((await page.getByTestId('np-active-transport').textContent())?.trim(), want.line, `${where}: the transport in use`);
    const rows = await page.getByTestId('np-server-path').evaluateAll((els) => els.map((el) => [el.dataset.transport, el.dataset.status]));
    assert.deepEqual(rows, want.rows, `${where}: the paths and their states`);
  }
}
networkPathNamesTheTransportInUse.colourBlind = true;

/**
 * Over a feed that sends a snapshot every second with its round trips moving (a live call), no line
 * of the graph leaves the DOM in any painted frame, no edge is remounted, and the canvas does not
 * flash: before, React Flow re-adopted every card each snapshot and every edge blinked out for a frame.
 */
async function networkPathGraphHoldsStillOnALiveFeed({ page, url }) {
  // The flash runs only in Full motion, which the sweep's reduced-motion context would switch off.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(url('network-path-live'));
  await page.getByTestId('network-path-dialog').waitFor();
  await page.locator('.react-flow__edges > svg').first().waitFor();
  const seen = await page.evaluate(() => new Promise((done) => {
    const edges = () => [...document.querySelectorAll('.react-flow__edges > svg')];
    const first = edges();
    const canvas = document.querySelector('[data-testid="np-canvas"]');
    const fewer = []; let flashes = 0; const t0 = performance.now();
    const tick = () => {
      const now = edges();
      if (now.length < first.length) fewer.push(`${Math.round(performance.now() - t0)} ms: ${now.length} of ${first.length}`);
      if (canvas?.classList.contains('np-flash')) flashes += 1;
      if (performance.now() - t0 < 3500) requestAnimationFrame(tick);
      else done({ fewer, flashes, total: first.length, remounted: first.filter((el) => !el.isConnected).length });
    };
    requestAnimationFrame(tick);
  }));
  assert.ok(seen.total > 0, 'the live scenario drew no edges');
  assert.deepEqual(seen.fewer, [], `edges left the DOM in painted frames: ${seen.fewer.join(', ')}`);
  assert.equal(seen.remounted, 0, `${seen.remounted} of ${seen.total} edges were remounted by snapshots that changed only figures`);
  assert.equal(seen.flashes, 0, `the canvas flashed in ${seen.flashes} frames for snapshots that changed only figures`);
}
networkPathGraphHoldsStillOnALiveFeed.colourBlind = true;

/**
 * Found live: the workspace server's card said "NAT unknown" beside a working WebSocket, and the
 * notice said "this window has not asked the workspace" for relays. The server is a public endpoint
 * on its card; no card says "NAT unknown"; a call whose agent lists no relay asks the workspace and
 * says what it answered; and a session with relays shows each, a public endpoint.
 */
async function networkPathSaysHowEachNodeIsReached({ page, url }) {
  await open(page, url, 'network-path-direct-call');
  const server = page.getByTestId('np-node-workspace_server');
  assert.equal((await server.getByTestId('np-node-reach').textContent())?.trim(), 'Public endpoint', 'the server card does not say it is a public endpoint');
  assert.ok(await server.getByTestId('np-node-reach').isVisible(), 'the server card hides how it is reached');
  assert.equal(await page.getByText('NAT unknown').count(), 0, 'a card still says "NAT unknown"');
  const relays = page.getByTestId('np-relays');
  await relays.waitFor();
  assert.match((await relays.textContent()) ?? '', /^Relays unavailable: the workspace gave 3 relays \d+ s ago, but the agent lists none\.$/, 'the notice does not say what the workspace answered');
  await open(page, url, 'network-path-relay-ips');
  for (const kind of ['transformer', 'turn_relay']) {
    for (const card of await page.getByTestId(`np-node-${kind}`).all()) {
      const tag = card.getByTestId('np-node-reach');
      if ((await tag.count()) === 0) continue; // A relay's ribbon takes the tag's place on a phone.
      assert.equal((await tag.textContent())?.trim(), 'Public endpoint', `a ${kind} card does not say it is a public endpoint`);
    }
  }
  assert.equal(await page.getByTestId('np-relays').count(), 0, 'relays are listed, yet the panel says they are unavailable');
}

export const NETWORK_PATH_CHECKS = { networkPathSaysHowEachNodeIsReached, networkPathFitsAndNothingCollides, networkPathControlsAre44pxUnderAFinger, networkPathPassesAxe, networkPathNamesTheTransportInUse, networkPathGraphHoldsStillOnALiveFeed };

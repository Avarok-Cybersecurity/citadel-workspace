import { strict as assert } from 'node:assert';
import { inItsTypeface, settled } from './checks-controls.mjs';
import { smallTargets } from './mobile-fit-probe.mjs';
import { assertReadsAsPainted } from './checks-home.mjs';
import { CHAT_HEADER_STATES } from './chat-header-states.mjs';

/**
 * The direct chat header's status line, in every state of the approved design (scenarios-chat-header):
 * one 22px line under the name holding presence, the route, ONE security chip and the typing pill, every
 * item centred on the line. The chip and the pill are the same height (22px), the chip sits inside the
 * line on its centre (the old "End-to-end encrypted" chip floated beside the name, on the name's row), the
 * line never overflows, and the name truncates before the controls. The typing pill is always laid out, so
 * typing moves nothing. A phone keeps presence and the chip's icon; there the typing pill crossfades into
 * presence's own slot (someone typing is online), so no status-line text is ever cut and the icon never
 * moves; the name is a 44px button that opens the details, where the route is written out. Measured by bounding box, not by text.
 */
const HEADER = '[data-testid="p2p-chat-header"]';

function measure(header) {
  const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height, mid: b.top + b.height / 2 }; };
  const bar = document.querySelector(header);
  const line = bar.querySelector('[data-testid="chat-status-line"]');
  const name = bar.querySelector('[data-testid="chat-peer-name"]');
  const chip = bar.querySelector('[data-testid="chat-security-chip"]');
  const pill = bar.querySelector('[data-testid="chat-typing-pill"]');
  const items = [...line.children].filter((el) => el.getAttribute('aria-hidden') !== 'true' || el === pill || el.matches('button'));
  return {
    bar: box(bar), line: { ...box(line), overflows: line.scrollWidth > line.clientWidth + 1 }, name: { ...box(name), cut: name.scrollWidth > name.clientWidth },
    actions: box(bar.querySelector('[data-testid="chat-header-actions"]')),
    chip: chip && { ...box(chip), tone: chip.dataset.tone, inLine: line.contains(chip) },
    glyph: (() => { const g = bar.querySelector('[data-testid="chat-security-glyph"]'); return g && { ...box(g.querySelector('svg')), tone: g.dataset.tone }; })(),
    // The pill's laid-out height: while hidden it is drawn scaled down about its centre, in the slot it keeps.
    pill: pill && { ...box(pill), height: pill.offsetHeight, opacity: Number(getComputedStyle(pill).opacity) },
    items: items.map((el) => ({ testid: el.dataset.testid ?? el.tagName, ...box(el) })),
    presence: bar.querySelector('[data-testid="chat-peer-status"]')?.textContent ?? null,
    // Every piece of text on the line whose words do not fit its box (an ellipsis, or a clip), hidden ones too;
    // not the words kept for assistive tech, which sr-only clips to 1px by design.
    ellipsized: [...line.querySelectorAll('*')].filter((el) => !el.closest('.sr-only') && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '') && el.scrollWidth > el.clientWidth + 0.5).map((el) => el.textContent),
    slot: (() => { const el = bar.querySelector('[data-testid="chat-presence-slot"]'); return el && { ...box(el), holdsPill: el.contains(pill) }; })(),
    presenceOpacity: (() => { const p = bar.querySelector('[data-testid="chat-presence-slot"] > :not(:last-child)'); return p ? Number(getComputedStyle(p).opacity) : null; })(),
    route: line.querySelector('[data-testid="chat-connection-path"]')?.textContent ?? null,
    oldChip: document.querySelector('[data-testid="chat-encrypted-chip"]') !== null,
    pageWidth: document.documentElement.scrollWidth,
  };
}

const near = (a, b, tol) => Math.abs(a - b) <= tol;

async function open(page, url, scenario) {
  await page.goto(url(scenario));
  await page.locator(HEADER).waitFor();
  // A changed key raises its screen on its own; the line is measured behind it once it is put aside.
  if (scenario === 'chat-header-key-changed') {
    await page.getByTestId('peer-key-changed').waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByTestId('peer-key-changed').waitFor({ state: 'detached' });
  }
  // Two loads are compared to half a pixel: one measured in the fallback face puts the chip 4px off.
  await inItsTypeface(page);
  await settled(page);
  return page.evaluate(measure, HEADER);
}

async function theStatusLineHoldsOneChipOnItsCentre({ page, url, viewport }) {
  const phone = viewport.width < 768;
  let restingChipLeft = null;
  for (const [scenario, [, [presence, route, tone, typing]]] of Object.entries(CHAT_HEADER_STATES)) {
    const m = await open(page, url, scenario);
    const at = `${scenario} at ${viewport.width}px`;
    assert.ok(!m.oldChip, `${at}: the separate "End-to-end encrypted" chip is still drawn`);
    assert.equal(m.presence, presence, `${at}: the line says "${m.presence}" for presence`);
    assert.ok(near(m.line.height, 22, 0.5), `${at}: the status line is ${m.line.height}px tall, not 22`);
    if (phone) assert.deepEqual(m.ellipsized, [], `${at}: status-line text is cut on a phone: ${JSON.stringify(m.ellipsized)}`);
    // The pill is always laid out (hidden) so typing moves nothing: its own slot on a desktop, presence's on a phone.
    assert.ok(m.pill !== null, `${at}: no typing slot is laid out, so typing would move the line`);
    assert.ok(near(m.pill.height, 22, 0.5), `${at}: the typing pill is ${m.pill.height}px tall, not 22`);
    assert.ok(near(m.pill.mid, m.line.mid, 1), `${at}: the typing pill's centre is ${(m.pill.mid - m.line.mid).toFixed(1)}px off the line's`);
    assert.equal(m.pill.opacity > 0.99, typing, `${at}: the typing pill is ${typing ? 'hidden while typing' : 'shown while nobody types'}`);
    assert.ok(!m.line.overflows && m.line.right <= m.bar.right + 0.5 && m.pageWidth <= viewport.width, `${at}: the status line overflows`);
    assert.ok(m.name.right <= m.actions.left + 0.5 && m.actions.right <= viewport.width + 0.5, `${at}: the name runs into the controls`);
    if (scenario === 'chat-header-long-name') assert.ok(m.name.cut, `${at}: a name too long for the row is not truncated`);
    for (const item of m.items) assert.ok(near(item.mid, m.line.mid, 1), `${at}: ${item.testid} sits ${(item.mid - m.line.mid).toFixed(1)}px off the line's centre`);
    if (phone) {
      assert.equal(m.chip, null, `${at}: a phone draws the whole chip, in the room the status needs`);
      assert.equal(m.route, null, `${at}: a phone draws the route on the line; it belongs in the details`);
      assert.ok(m.glyph !== null && near(m.glyph.width, 12, 0.5) && m.glyph.tone === tone, `${at}: the chip's icon is missing, not 12px, or not ${tone}`);
      assert.ok(near(m.glyph.mid, m.line.mid, 1), `${at}: the chip's icon is off the line's centre`);
      // Someone typing is online: the pill takes presence's place, crossfading in its slot, and the icon stays put.
      // Measured while shown: hidden, the pill is drawn scaled down about its centre.
      assert.ok(m.slot !== null && m.slot.holdsPill, `${at}: the typing pill is not in presence's slot`);
      if (typing) assert.ok(near(m.pill.left, m.slot.left, 0.5) && m.pill.right <= m.slot.right + 0.5, `${at}: the typing pill is drawn outside presence's slot`);
      assert.equal(m.presenceOpacity, typing ? 0 : 1, `${at}: presence is ${typing ? 'still shown beside' : 'hidden without'} the typing pill`);
      if (scenario === 'chat-header-verified-direct') restingChipLeft = m.glyph.left;
      if (typing) assert.ok(restingChipLeft !== null && near(m.glyph.left, restingChipLeft, 0.5), `${at}: typing moved the lock from ${restingChipLeft} to ${m.glyph.left}`);
      assert.ok(m.bar.height <= 60, `${at}: the header is ${Math.round(m.bar.height)}px tall on a phone; one row is at most 60`);
      assert.deepEqual(await page.evaluate(smallTargets, [HEADER, 44]), [], `${at}: a target under 44px`);
    } else {
      assert.equal(m.route, route, `${at}: the route reads "${m.route}"`);
      assert.ok(m.chip !== null && m.chip.inLine && m.chip.tone === tone, `${at}: the chip is missing, outside the status line, or not ${tone}`);
      assert.ok(near(m.chip.height, 22, 0.5) && near(m.chip.height, m.pill.height, 0.5), `${at}: the chip is ${m.chip.height}px, the pill ${m.pill.height}px; both must be 22`);
      assert.ok(near(m.chip.mid, m.line.mid, 1), `${at}: the chip's centre is ${(m.chip.mid - m.line.mid).toFixed(1)}px off the line's`);
      assert.ok(m.chip.top >= m.name.bottom, `${at}: the chip rides up beside the name`);
      await assertReadsAsPainted(page, '[data-testid="chat-security-chip"]', `${at} chip`);
      // Typing must not move anything: the same line with and without it puts the chip in one place.
      if (scenario === 'chat-header-verified-direct') restingChipLeft = m.chip.left;
      if (typing) assert.ok(restingChipLeft !== null && near(m.chip.left, restingChipLeft, 0.5), `${at}: typing moved the chip from ${restingChipLeft} to ${m.chip.left}`);
    }
  }
}

/** On a phone the name opens the details: the route written out, the security row a 44px way to the identity screen. */
async function theNameOpensTheDetailsOnAPhone({ page, url, viewport }) {
  if (viewport.width >= 768) return;
  await open(page, url, 'chat-header-unverified-relayed');
  await page.getByTestId('chat-peer-details').click();
  const sheet = page.getByTestId('chat-details-sheet');
  await sheet.waitFor();
  await settled(page);
  const m = await page.evaluate(() => {
    const b = (el) => el.getBoundingClientRect();
    const sheet = document.querySelector('[data-testid="chat-details-sheet"]');
    return { sheet: b(sheet), route: sheet.querySelector('[data-testid="chat-connection-path"]')?.textContent, security: b(sheet.querySelector('[data-testid="chat-details-security"]')) };
  });
  assert.equal(m.route, 'Relayed', 'the details do not say how messages travel');
  assert.ok(m.sheet.left >= -0.5 && m.sheet.right <= viewport.width + 0.5 && m.sheet.bottom <= viewport.height + 0.5, 'the details leave the screen');
  assert.ok(m.security.height >= 43.5, `the security row is ${Math.round(m.security.height)}px tall`);
  await page.getByTestId('chat-details-security').click();
  await page.getByTestId('peer-safety-number').waitFor();
}

/** With the device offline the line says so, whole and in place, and "Online" is back once the network is. */
async function anOfflineDeviceIsNotShownAContactOnline({ page, url, viewport }) {
  const before = await open(page, url, 'chat-header-verified-direct');
  assert.equal(before.presence, 'Online');
  await page.context().setOffline(true);
  await page.locator(HEADER).getByText('You’re offline').first().waitFor();
  await settled(page);
  const m = await page.evaluate(measure, HEADER);
  assert.equal(m.presence, 'You’re offline');
  assert.notEqual(m.route, before.route ?? '', `the line still names the live route "${m.route}"`);
  assert.ok(!m.line.overflows && m.pageWidth <= viewport.width, 'the status line overflows');
  assert.deepEqual(m.ellipsized, [], `status-line text is cut: ${JSON.stringify(m.ellipsized)}`);
  assert.ok(near(m.bar.height, before.bar.height, 0.5), `the header grew from ${before.bar.height} to ${m.bar.height}px`);
  await page.context().setOffline(false);
  await page.locator(HEADER).getByText('Online', { exact: true }).first().waitFor();
}

export const CHAT_HEADER_CHECKS = { theStatusLineHoldsOneChipOnItsCentre, theNameOpensTheDetailsOnAPhone, anOfflineDeviceIsNotShownAContactOnline };

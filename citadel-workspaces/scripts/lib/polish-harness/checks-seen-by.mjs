import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * The seen-by faces under a space chat's messages, by bounding box against their neighbours, not only
 * the viewport (memory: overflow checks miss sibling collisions): each row is a 44px target that
 * touches no bubble, no time, no tick and not the composer, sits under the message it belongs to and
 * inside the window; the newest row draws four faces and a "+2"; and it opens the names in place.
 */
const HIT_PX = 44;

const measure = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const q = (sel) => [...document.querySelectorAll(sel)];
  return {
    width: window.innerWidth, height: window.innerHeight, pageScroll: document.documentElement.scrollWidth - window.innerWidth,
    rows: q('[data-testid="seen-by-row"]').map((row) => ({
      for: row.dataset.seenByFor, trigger: box(row.querySelector('[data-testid="seen-by-trigger"]')),
      label: row.querySelector('[data-testid="seen-by-trigger"]').getAttribute('aria-label'),
      faces: row.querySelectorAll('[data-testid="avatar-group-face"]').length,
      overflow: row.querySelector('[data-testid="avatar-group-overflow"]')?.textContent ?? null,
    })),
    bubbles: q('[data-message-id]').map((el) => ({ id: el.dataset.messageId, ...box(el) })),
    neighbours: q('[data-testid="message-timestamp"], [data-testid="message-status-details-trigger"], [data-testid="message-line"]').map(box),
    composer: box(document.querySelector('[data-testid="chat-composer"]')),
  };
};

const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const r = (n) => Math.round(n);

async function seenByFacesTouchNothing({ page, url }) {
  await page.goto(url('seen-by'));
  await page.getByTestId('seen-by-row').first().waitFor();
  await settled(page);
  const m = await page.evaluate(measure);
  assert.equal(m.pageScroll <= 0, true, `the page scrolls sideways by ${m.pageScroll}px`);
  assert.deepEqual(m.rows.map((row) => row.for), ['s3', 's5'], `rows stand under ${m.rows.map((row) => row.for).join(', ')}, not where readers stop (s3, s5)`);
  for (const row of m.rows) {
    const where = `the row under ${row.for}`;
    const t = row.trigger;
    assert.ok(t.height >= HIT_PX - 0.5 && t.width >= HIT_PX - 0.5, `${where} is a ${r(t.width)}x${r(t.height)} target, under ${HIT_PX}px`);
    assert.ok(t.left >= 0 && t.right <= m.width + 0.5, `${where} [${r(t.left)}, ${r(t.right)}] leaves the ${m.width}px window`);
    for (const b of m.bubbles) assert.ok(!overlaps(t, b), `${where} [${r(t.top)}-${r(t.bottom)}] covers message ${b.id} [${r(b.top)}-${r(b.bottom)}]`);
    for (const n of m.neighbours) assert.ok(!overlaps(t, n), `${where} covers a time or tick at [${r(n.left)}, ${r(n.top)}]`);
    assert.ok(!overlaps(t, m.composer), `${where} covers the composer`);
    const own = m.bubbles.find((b) => b.id === row.for);
    const next = m.bubbles.find((b) => b.top > own.bottom);
    assert.ok(t.top >= own.bottom - 0.5 && (next === undefined || t.bottom <= next.top + 0.5), `${where} does not stand between its message and the next`);
  }
  const newest = m.rows.at(-1);
  assert.equal(newest.faces, 4, `the newest row draws ${newest.faces} faces, not 4`);
  assert.equal(newest.overflow, '+2', `the newest row's last circle says ${newest.overflow}, not +2`);
  assert.equal(newest.label, 'Seen by Donald Knuth, Barbara Liskov and 4 others');
  assert.ok(newest.trigger.bottom <= m.composer.top + 0.5 && newest.trigger.top >= 0, 'the newest row is not in sight above the composer');
}

async function seenByOpensTheNamesInPlace({ page, url }) {
  await page.goto(url('seen-by'));
  const trigger = page.locator('[data-seen-by-for="s5"] [data-testid="seen-by-trigger"]');
  await trigger.waitFor();
  await settled(page);
  await trigger.focus();
  await page.keyboard.press('Enter');
  const details = page.getByTestId('seen-by-details');
  await details.waitFor();
  await details.scrollIntoViewIfNeeded();
  const names = await details.getByRole('listitem').allTextContents();
  assert.equal(names.length, 6, `the details name ${names.length} people, not 6`);
  const d = await details.boundingBox();
  const width = page.viewportSize().width;
  assert.ok(d.x >= 0 && d.x + d.width <= width + 0.5, `the names [${r(d.x)}, ${r(d.x + d.width)}] leave the ${width}px window`);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
}

export const SEEN_BY_CHECKS = { seenByFacesTouchNothing, seenByOpensTheNamesInPlace };

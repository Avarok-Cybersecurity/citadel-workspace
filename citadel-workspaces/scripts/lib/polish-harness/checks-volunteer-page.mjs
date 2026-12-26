import { strict as assert } from 'node:assert';
import { fits } from './checks-volunteer.mjs';

/**
 * Settings → Volunteer's frame at 390px and on a desktop: three 44px tabs on one line inside the
 * page; Network's four limits, each a 44px field under its own label, one column on a phone and
 * two on a desktop, with Save and Reset as 44px buttons inside the row; Compute's line in the
 * middle of its tab both ways; and Privacy's link to the page a 44px target beside the consent.
 */
const inside = (inner, outer, what) => {
  assert.ok(inner.x >= outer.x - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5, `${what} ${JSON.stringify(inner)} overhangs ${JSON.stringify(outer)}`);
};

async function openTab(page, url, name) {
  await page.goto(url('volunteer-off'));
  await page.getByTestId('volunteer-page').waitFor({ state: 'visible' });
  if (name !== null) await page.getByRole('tab', { name }).click();
}

const theTabsFit = async ({ page, url, viewport }) => {
  await openTab(page, url, null);
  await fits(page, viewport);
  const frame = await page.getByTestId('volunteer-harness').boundingBox();
  const tabs = await page.getByRole('tab').evaluateAll((nodes) => nodes.map((n) => ({ text: n.textContent, selected: n.getAttribute('aria-selected'), ...n.getBoundingClientRect().toJSON() })));
  assert.deepEqual(tabs.map((t) => t.text), ['General', 'Network', 'Compute']);
  assert.equal(tabs[0].selected, 'true', 'General is open first');
  for (const t of tabs) {
    assert.ok(t.height >= 44, `the ${t.text} tab is ${t.height}px tall`);
    inside(t, frame, `the ${t.text} tab`);
    assert.ok(Math.abs(t.top - tabs[0].top) < 1, `the ${t.text} tab is off the line of the first`);
  }
};

const theLimitsFit = async ({ page, url, viewport }) => {
  await openTab(page, url, 'Network');
  const form = page.getByTestId('volunteer-limits');
  await form.waitFor({ state: 'visible' });
  await fits(page, viewport);
  const box = await form.boundingBox();
  const fields = await form.locator('input').evaluateAll((nodes) => nodes.map((n) => {
    const label = document.querySelector(`label[for="${n.id}"]`).getBoundingClientRect();
    return { id: n.id, value: n.value, label: label.toJSON(), ...n.getBoundingClientRect().toJSON() };
  }));
  assert.deepEqual(fields.map((f) => f.value), ['12.5', '2.5', '8', '2'], 'the held limits, bandwidth in Mbit/s');
  for (const f of fields) {
    assert.ok(f.height >= 44, `${f.id} is ${f.height}px tall`);
    inside(f, box, f.id);
    assert.ok(f.label.bottom <= f.top + 0.5, `${f.id}'s label ${JSON.stringify(f.label)} is not above it`);
    assert.ok(f.label.right > f.left && f.label.left < f.right, `${f.id}'s label is not over its own field`);
  }
  const columns = new Set(fields.map((f) => Math.round(f.left))).size;
  assert.equal(columns, viewport.width < 640 ? 1 : 2, `the limits stand in ${columns} columns at ${viewport.width}px`);
  for (const name of ['Save limits', 'Reset to defaults']) {
    const b = await form.getByRole('button', { name }).boundingBox();
    assert.ok(b.height >= 44, `${name} is ${b.height}px tall`);
    inside(b, box, name);
  }
};

const theComputeLineIsCentred = async ({ page, url, viewport }) => {
  await openTab(page, url, 'Compute');
  const panel = page.getByTestId('volunteer-compute');
  await panel.waitFor({ state: 'visible' });
  await fits(page, viewport);
  const p = await panel.boundingBox();
  const line = await panel.locator('p').evaluate((n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().toJSON(); });
  assert.equal(await panel.textContent(), 'Decentralized & Distributed AI Coming Soon!');
  const dx = line.x + line.width / 2 - (p.x + p.width / 2);
  const dy = line.y + line.height / 2 - (p.y + p.height / 2);
  assert.ok(Math.abs(dx) <= 1 && Math.abs(dy) <= 1, `the line is ${dx.toFixed(1)}px across and ${dy.toFixed(1)}px down from the middle of its tab`);
  inside(line, p, 'the Compute line');
};

const theConsentLinksToVolunteer = async ({ page, url, viewport }) => {
  await page.goto(url('volunteer-consent'));
  const row = page.getByTestId('peer-relay-consent-setting');
  await row.waitFor({ state: 'visible' });
  await fits(page, viewport);
  const consent = await row.locator('label').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
  assert.ok(consent.length === 2 && consent.every((h) => h >= 44), `a consent choice is shorter than 44px: ${consent}`);
  const link = page.getByRole('link', { name: 'Volunteer Mode settings' });
  assert.equal(await link.getAttribute('href'), '/settings/volunteer');
  const b = await link.boundingBox();
  assert.ok(b.height >= 44, `the link to the Volunteer page is ${b.height}px tall`);
  assert.ok(b.x + b.width <= viewport.width + 0.5, `the link ${JSON.stringify(b)} leaves the viewport`);
  assert.equal(await page.getByRole('switch').count(), 0, 'Volunteer Mode is not drawn a second time in Privacy');
};

export const VOLUNTEER_PAGE_CHECKS = {
  theVolunteerTabsFit: theTabsFit,
  theVolunteerLimitsFit: theLimitsFit,
  theVolunteerComputeLineIsCentred: theComputeLineIsCentred,
  thePrivacyConsentLinksToVolunteer: theConsentLinksToVolunteer,
};

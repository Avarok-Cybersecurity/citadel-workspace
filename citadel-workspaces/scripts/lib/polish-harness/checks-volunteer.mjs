import { strict as assert } from 'node:assert';

/**
 * Volunteer Mode at 390px and on a desktop: nothing scrolls sideways or leaves its row, the
 * switch stays on the title line, every control a person taps is a 44px target, the recent list
 * wraps inside the row, and the heart is drawn. The volunteered chip keeps its heart and fits.
 */
async function fits(page, viewport) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px at ${viewport.width}px`);
}

const theRowFits = (scenario, { controls }) => async ({ page, url, viewport }) => {
  await page.goto(url(scenario));
  const row = page.getByTestId('volunteer-mode-setting');
  await row.waitFor({ state: 'visible' });
  await fits(page, viewport);
  const box = await row.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, `the row ${JSON.stringify(box)} leaves the viewport`);
  const heart = await page.getByTestId('volunteer-heart').boundingBox();
  assert.ok(heart && heart.width >= 16, 'the green heart is drawn');
  const title = await row.getByText('Volunteer Mode', { exact: true }).boundingBox();
  const toggle = await row.getByRole('switch').boundingBox();
  assert.ok(toggle.y < title.y + title.height && toggle.y + toggle.height > title.y, `the switch ${JSON.stringify(toggle)} is not on the title line ${JSON.stringify(title)}`);
  assert.ok(toggle.x + toggle.width <= box.x + box.width + 0.5, 'the switch overhangs the row');
  assert.equal(await page.getByTestId('volunteer-mode-controls').count(), controls ? 1 : 0, 'the controls show only when on');
  if (!controls) return;
  const targets = await row.locator('[data-testid="volunteer-mode-controls"] label, [data-testid="volunteer-stop"]').evaluateAll(
    (nodes) => nodes.map((n) => ({ id: n.getAttribute('for') ?? n.dataset.testid, ...n.getBoundingClientRect().toJSON() })),
  );
  assert.ok(targets.length >= 5, `the bandwidth choices, calls and Stop now are drawn, found ${targets.length}`);
  for (const t of targets) {
    assert.ok(t.height >= 44, `${t.id} is ${t.height}px tall`);
    assert.ok(t.x >= box.x - 0.5 && t.x + t.width <= box.x + box.width + 0.5, `${t.id} ${JSON.stringify(t)} overhangs the row`);
  }
  // A wrapped choice still fits its 44px box, so count the text's own line boxes.
  const lines = await row.locator('label[for^="volunteer-bw-"]').evaluateAll((nodes) => nodes.map((n) => {
    const text = [...n.childNodes].filter((c) => c.nodeType === Node.TEXT_NODE && c.textContent.trim() !== '');
    const tops = text.flatMap((t) => { const range = document.createRange(); range.selectNodeContents(t); return [...range.getClientRects()].map((r) => Math.round(r.top)); });
    return { text: n.textContent, lines: new Set(tops).size };
  }));
  for (const l of lines) assert.equal(l.lines, 1, `the bandwidth choice "${l.text}" wraps onto ${l.lines} lines`);
  for (const item of await row.locator('[data-testid="volunteer-recent"] li').all()) {
    const b = await item.boundingBox();
    assert.ok(b.x + b.width <= box.x + box.width + 0.5, `a recent entry ${JSON.stringify(b)} overhangs the row`);
  }
  const consent = await page.getByTestId('peer-relay-consent-setting').locator('label').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
  assert.ok(consent.every((h) => h >= 44), `a consent choice is shorter than 44px: ${consent}`);
};

const theCannotRowSaysWhy = async ({ page, url, viewport }) => {
  await page.goto(url('volunteer-cannot'));
  await page.getByTestId('volunteer-cannot').waitFor({ state: 'visible' });
  await fits(page, viewport);
  assert.ok(await page.getByRole('switch').isDisabled(), 'the switch is disabled');
};

const theChipKeepsItsHeart = async ({ page, url, viewport }) => {
  await page.goto(url('volunteer-chip'));
  const chip = page.getByTestId('chat-path-chip');
  await chip.waitFor({ state: 'visible' });
  await fits(page, viewport);
  assert.equal(await page.getByTestId('chat-connection-path').getAttribute('data-volunteer'), 'true');
  const box = await chip.boundingBox();
  assert.ok(box.x + box.width <= viewport.width + 0.5, `the chip ${JSON.stringify(box)} leaves the viewport`);
  const lineHeight = await chip.evaluate((n) => parseFloat(getComputedStyle(n).lineHeight));
  assert.ok(box.width <= 240.5 && box.height < 2 * lineHeight, `a long name grows the chip to ${box.width}x${box.height} (line ${lineHeight}px) instead of truncating`);
  const spill = await page.getByTestId('chat-connection-path').evaluate((n) => n.scrollWidth - n.clientWidth);
  assert.ok(spill <= 1, `the name spills ${spill}px out of the chip over what follows it`);
  const heart = await chip.locator('svg').boundingBox();
  assert.ok(heart.x >= box.x + 4 && heart.x + heart.width <= box.x + box.width, `the heart ${JSON.stringify(heart)} sits outside the chip ${JSON.stringify(box)}`);
  const next = await page.getByTestId('volunteer-chip-neighbour').boundingBox();
  assert.ok(next.x >= box.x + box.width && Math.abs(next.y + next.height / 2 - (box.y + box.height / 2)) < 4, 'the status line item after the chip is pushed off its line');
};

export const VOLUNTEER_CHECKS = {
  theVolunteerRowFitsWhenOff: theRowFits('volunteer-off', { controls: false }),
  theVolunteerRowFitsWhileHelping: theRowFits('volunteer-helping', { controls: true }),
  theVolunteerRowSaysWhyItCannot: theCannotRowSaysWhy,
  theVolunteeredChipKeepsItsHeart: theChipKeepsItsHeart,
};

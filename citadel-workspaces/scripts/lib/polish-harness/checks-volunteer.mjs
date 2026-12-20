import { strict as assert } from 'node:assert';

/**
 * Volunteer Mode at 390px and on a desktop: nothing scrolls sideways or leaves its row, the
 * switch stays on the title line, every control a person taps is a 44px target, the recent list
 * wraps inside the row, the pairs relayed now are listed inside it, the tunnels are counted against
 * the limit, and the heart is drawn. The volunteered chip keeps its heart and fits.
 */
export async function fits(page, viewport) {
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
  assert.ok(targets.length >= 2, `calls and Stop now are drawn, found ${targets.length}`);
  for (const t of targets) {
    assert.ok(t.height >= 44, `${t.id} is ${t.height}px tall`);
    assert.ok(t.x >= box.x - 0.5 && t.x + t.width <= box.x + box.width + 0.5, `${t.id} ${JSON.stringify(t)} overhangs the row`);
  }
  assert.ok(await row.getByTestId('volunteer-relaying').locator('li').count() >= 2, 'the pairs relayed now are listed');
  for (const item of await row.locator('[data-testid="volunteer-recent"] li, [data-testid="volunteer-relaying"] li').all()) {
    const b = await item.boundingBox();
    assert.ok(b.x + b.width <= box.x + box.width + 0.5, `an entry ${JSON.stringify(b)} overhangs the row`);
  }
  assert.equal(await row.getByTestId('volunteer-tunnels').textContent(), '2 of 8', 'the tunnels in use are counted against the limit');
};

const theCannotRowSaysWhy = async ({ page, url, viewport }) => {
  await page.goto(url('volunteer-cannot'));
  await page.getByTestId('volunteer-cannot').waitFor({ state: 'visible' });
  await fits(page, viewport);
  assert.ok(await page.getByRole('switch').isDisabled(), 'the switch is disabled');
};

const theInPageRowSaysItPauses = async (ctx) => {
  await theRowFits('volunteer-in-page', { controls: true })(ctx);
  const row = ctx.page.getByTestId('volunteer-mode-setting');
  assert.ok(!(await row.getByRole('switch').isDisabled()), 'the switch is enabled in an in-page agent');
  const note = await row.getByTestId('volunteer-background').boundingBox();
  const box = await row.boundingBox();
  const toggle = await row.getByRole('switch').boundingBox();
  assert.ok(note && note.height > 0, 'the background note is drawn');
  assert.ok(note.x >= box.x - 0.5 && note.x + note.width <= box.x + box.width + 0.5, `the note ${JSON.stringify(note)} overhangs the row`);
  const overlaps = note.x < toggle.x + toggle.width && toggle.x < note.x + note.width && note.y < toggle.y + toggle.height && toggle.y < note.y + note.height;
  assert.ok(!overlaps, `the note ${JSON.stringify(note)} runs under the switch ${JSON.stringify(toggle)}`);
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
  theInPageVolunteerRowSaysItPauses: theInPageRowSaysItPauses,
  theVolunteeredChipKeepsItsHeart: theChipKeepsItsHeart,
};

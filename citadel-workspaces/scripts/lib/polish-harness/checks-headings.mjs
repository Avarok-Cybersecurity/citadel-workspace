/**
 * How a page reads to somebody who moves by its headings (check-mobile-fit.mjs): one title, and no level
 * skipped under it. Files had no heading at all, and Notifications went from 2 to 4 (live audit D25).
 */
import assert from 'node:assert/strict';

/** Each page, and a heading it must show, so that a section still loading cannot pass for a tidy one. */
const PAGES = [
  ['file-manager', '', 'Files'],
  ['settings-page', '&section=notifications', 'Notifications on this device'],
  ['settings-page', '&section=members', 'Members and roles'],
  ['settings-page', '&section=privacy', 'Privacy'],
];

export async function headingsLeadThroughAPage({ page, url }) {
  const wrong = [];
  for (const [scene, params, shows] of PAGES) {
    const name = `${scene}${params}`;
    await page.goto(`${url(scene)}${params}`);
    await page.getByRole('heading', { name: shows, exact: true }).waitFor({ state: 'attached', timeout: 10_000 }).catch(() => wrong.push(`${name}: no heading "${shows}"`));
    const main = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
      .filter((h) => h.checkVisibility() && !h.closest('nav, aside')).map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.trim() })));
    const titles = main.filter((h) => h.level === 1);
    if (titles.length !== 1) wrong.push(`${name}: ${titles.length} titles`);
    main.forEach((h, i) => { if (i > 0 && h.level > main[i - 1].level + 1) wrong.push(`${name}: "${h.text}" is level ${h.level}, under level ${main[i - 1].level}`); });
  }
  assert.deepEqual(wrong, [], wrong.join(' | '));
}

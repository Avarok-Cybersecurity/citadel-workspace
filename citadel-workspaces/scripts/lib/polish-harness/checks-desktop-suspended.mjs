import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

/**
 * The apps a person has suspended, in every look's bar: their boxes stand in it and on nothing else,
 * the last one lists what does not fit, and the card over each is whole on the screen, readable, says
 * what happened, and offers only what can be done.
 */
const LOOKS = ['classic', 'ledge', 'altitude'];
const OFFERS = { plain: ['Resume', 'Throw away'], late: ['Resume', 'Throw away'], crashed: ['Resume', 'Throw away'], unreadable: ['Save a copy', 'Throw away'], updated: ['Resume', 'Throw away'], gone: ['Install again', 'Save a copy', 'Throw away'] };
const SAYS = { plain: /2 cards moved/, late: /did not answer in time\. Kept as it was at/, crashed: /stopped by itself\. Kept as it was at/, unreadable: /cannot open/, updated: /updated while suspended/, gone: /no longer installed/ };

async function aSuspendedAppSaysWhatHappened({ page, url, viewport }) {
  const phone = viewport.width < 768;
  for (const look of LOOKS) {
    await page.goto(`${url('desk-suspended')}&look=${look}`);
    const boxes = page.getByTestId('desk-suspended');
    // A phone's row has one box: with nine suspended it is the list of them (one app's own card on a phone is checks-start-bars.mjs).
    await page.locator('.desk-zz-box').first().waitFor();
    await settled(page);
    const at = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom }; };
      const bar = document.querySelector('[data-testid="desk-taskbar"], [data-testid="desk-switcher"]');
      const all = [...bar.querySelectorAll('button, time, input')].filter((el) => el.getBoundingClientRect().width > 0);
      return { bar: box(bar), held: all.map((el) => ({ zz: el.matches('.desk-zz-box'), what: el.getAttribute('aria-label') ?? el.textContent, ...box(el) })) };
    });
    for (const z of at.held.filter((h) => h.zz)) {
      assert.ok(z.x >= Math.max(0, at.bar.x) && z.r <= Math.min(viewport.width, at.bar.r) + 0.5 && z.y >= at.bar.y - 0.5 && z.b <= at.bar.b + 0.5, `${look}: the box of ${z.what} leaves the bar (${JSON.stringify(z)} in ${JSON.stringify(at.bar)})`);
      for (const o of at.held) assert.ok(o === z || o.r <= z.x + 0.5 || o.x >= z.r - 0.5, `${look}: the box of ${z.what} lies on ${o.what}`);
    }
    assert.ok(await page.getByTestId('desk-suspended-more').isVisible(), `${look}: nine fit, and the last does not list the rest`);
    const shown = Math.min(await boxes.count(), phone ? 2 : 6);
    const card = page.getByTestId('desk-suspended-card');
    for (let i = 0; i < shown; i += 1) {
      const kind = Object.keys(OFFERS)[i];
      await page.keyboard.press('Tab');
      await boxes.nth(i).focus();
      await card.waitFor();
      await settled(page);
      const words = await card.innerText();
      assert.match(words, SAYS[kind], `${look}: ${kind}`);
      assert.deepEqual((await card.getByRole('button').allInnerTexts()).map((t) => t.split(/[….\n]/)[0].trim()), OFFERS[kind], `${look}: what ${kind} offers`);
      const whole = await card.evaluate((el) => { const r = el.getBoundingClientRect(); return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth && [[r.x + 6, r.y + 6], [r.right - 6, r.bottom - 6]].every(([x, y]) => el.contains(document.elementFromPoint(x, y))); });
      assert.ok(whole, `${look}: the card of ${kind} is cut off or covered`);
      const axe = await new AxeBuilder({ page }).include('.desk-zz').analyze();
      assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 160)}`), [], `${look}: ${kind}`);
      await page.keyboard.press('Escape');
      await card.waitFor({ state: 'detached' });
    }
    await page.getByTestId('desk-suspended-more').click();
    await card.waitFor();
    await settled(page);
    assert.ok(await card.getByRole('button', { name: /^Resume/ }).count() > 0, `${look}: the list has nothing to resume`);
    await card.getByRole('button', { name: /^Throw away/ }).first().click();
    await page.getByTestId('desk-suspended-gone').click();
    await settled(page);
    assert.equal(await boxes.count() + Number((await page.getByTestId('desk-suspended-more').innerText()).slice(1)), 8, `${look}: one of nine was thrown away`);
  }
  return undefined;
}

export const DESKTOP_SUSPENDED_CHECKS = { aSuspendedAppSaysWhatHappened };

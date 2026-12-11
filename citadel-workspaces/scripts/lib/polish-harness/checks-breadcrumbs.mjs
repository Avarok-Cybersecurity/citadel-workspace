import { strict as assert } from 'node:assert';
import { assertGroupBesideTheName, barIsMeasured, measureBar } from './checks-avatar-group.mjs';

/**
 * The header's breadcrumbs fit their bar at every width: nothing scrolls sideways, the trail ends
 * before the actions begin, and every segment shown sits inside the trail (a truncated name is
 * clipped inside its own box, not drawn over a neighbour). The node's member group sits between the
 * trail and the actions, overlapping neither. On a phone the row is the name's: no ancestor
 * is drawn, and the name keeps what the count and the actions leave. At desktop width every level
 * between the workspace (named in the top bar right above) and here is shown.
 */
/** It kept 43px beside the actions ("Da…"). At the harness's 16px root; the app's 14px leaves it more. */
const PHONE_TITLE_MIN_PX = 125;

async function breadcrumbsFitTheHeader({ page, url, viewport }) {
  await page.goto(url('office-header'));
  const trail = page.getByTestId('hierarchy-breadcrumbs');
  await trail.waitFor({ state: 'visible' });
  await barIsMeasured(page);
  const m = await page.evaluate(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
    const nav = document.querySelector('[data-testid="hierarchy-breadcrumbs"]');
    // By name: the trail and the member group share a box inside the bar, which also holds a slot for
    // what the page moves up into it (office-header-slot.ts).
    const bar = nav.closest('[data-testid="office-header-bar"]');
    const actions = bar.querySelector(':scope > [data-testid="office-header-actions"]');
    const shown = (el) => el.getBoundingClientRect().width > 0;
    const segments = [...nav.querySelectorAll('[data-testid="breadcrumb-ancestor"], [data-testid="breadcrumb-current"]')].filter(shown);
    return {
      pageScroll: document.documentElement.scrollWidth - window.innerWidth,
      barScroll: bar.scrollWidth - bar.clientWidth,
      nav: box(nav), actions: box(actions), bar: box(bar),
      segments: segments.map((el) => ({ id: el.dataset.testid, ...box(el) })),
      title: box(nav.querySelector('[data-testid="breadcrumb-current"]')),
      ancestors: [...nav.querySelectorAll('[data-testid="breadcrumb-ancestor"]')].filter(shown).length,
    };
  });
  assert.ok(m.pageScroll <= 0, `the page scrolls sideways by ${m.pageScroll}px`);
  assert.ok(m.barScroll <= 0, `the header bar overflows by ${m.barScroll}px`);
  assert.ok(m.nav.right <= m.actions.left + 0.5, `the trail runs ${Math.round(m.nav.right - m.actions.left)}px under the actions`);
  if (viewport.width < 768) assert.ok(m.title.width >= PHONE_TITLE_MIN_PX, `on a phone the page's name is squeezed to ${Math.round(m.title.width)}px, under ${PHONE_TITLE_MIN_PX}px`);
  for (const s of m.segments) assert.ok(s.left >= m.nav.left - 0.5 && s.right <= m.nav.right + 0.5, `${s.id} [${Math.round(s.left)}, ${Math.round(s.right)}] leaves the trail [${Math.round(m.nav.left)}, ${Math.round(m.nav.right)}]`);
  assertGroupBesideTheName(await page.evaluate(measureBar), `office-header ${viewport.width}px`);
  const hasGroup = await page.getByTestId('avatar-group').count() === 1;
  assert.ok(hasGroup, 'the bar shows no member group for a node with twelve members');
  assert.equal(m.ancestors, viewport.width < 768 ? 0 : 2, 'the levels drawn before the name');
}

export const BREADCRUMB_CHECKS = { breadcrumbsFitTheHeader };

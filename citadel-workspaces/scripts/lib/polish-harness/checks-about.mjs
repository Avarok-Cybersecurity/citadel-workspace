import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { LOOKS } from './checks-desktop.mjs';

/**
 * About: the version and this computer's figures, on its own page, as a section of Settings and as a
 * desktop window in each look. The figures move while it is on screen and nothing is asked while it is
 * not; no figure is announced; what is copied is what is shown; every control is 44px, nothing is
 * cut off or scrolls sideways, and axe finds nothing at AA.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const askedOf = (page) => page.evaluate(() => Number(document.documentElement.dataset.asked ?? '0'));

const measure = () => {
  const root = document.querySelector('[data-testid="about"]');
  const edge = root.getBoundingClientRect();
  const out = [...root.querySelectorAll('p, dt, dd, h2, a, button, svg, [role="meter"], pre')].filter((el) => el.getClientRects().length > 0).map((el) => ({ what: `${el.tagName} ${el.textContent.slice(0, 30)}`, box: el.getBoundingClientRect(), cut: el.scrollWidth - el.clientWidth, svg: el.tagName === 'svg' }))
    .filter(({ box, cut, svg }) => box.left < edge.left - 0.5 || box.right > edge.right + 0.5 || (!svg && cut > 1)).map(({ what }) => what);
  const small = [...root.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.textContent);
  return { out, small, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
};

async function fits(page) {
  await settled(page);
  const m = await page.evaluate(measure);
  assert.deepEqual(m.out, [], `outside the page or cut off: ${m.out.join(' | ')}`);
  assert.deepEqual(m.small, [], `under 44px: ${m.small.join(', ')}`);
  assert.ok(m.sideways <= 1, `the page scrolls sideways by ${m.sideways}px`);
}

async function clean(page, inside = '[data-testid="about"]') {
  const { violations } = await new AxeBuilder({ page }).include(inside).withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => `${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`), []);
}

async function aboutShowsThisComputerLive({ page, url }) {
  await page.goto(url('about'));
  await page.getByTestId('about-cpu').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="about-cpu-line"] path').getAttribute('d').split('L').length > 2, null, { timeout: 8000 });
  const line = await page.evaluate(() => {
    const svg = document.querySelector('[data-testid="about-cpu-line"]').getBoundingClientRect();
    const path = document.querySelector('[data-testid="about-cpu-line"] path').getBoundingClientRect();
    const cores = [...document.querySelectorAll('[data-testid="about-cores"] > span')].map((el) => el.getBoundingClientRect().width);
    return { right: svg.right - path.right, top: path.top - svg.top, bottom: svg.bottom - path.bottom, cores };
  });
  assert.ok(Math.abs(line.right) <= 1.5 && line.top >= -1 && line.bottom >= -1, `the CPU line does not end at its box's right edge, inside it: ${JSON.stringify(line)}`);
  assert.ok(line.cores.length === 16 && line.cores.every((w) => w >= 3), `the cores' bars are ${line.cores.map((w) => Math.round(w)).join(', ')}px wide`);
  const said = await page.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].filter((el) => el.querySelector('[data-testid="about-cpu"], [data-testid="about-memory"]') !== null).length);
  assert.equal(said, 0, 'a figure is announced each time it changes');
  await fits(page);
  await clean(page);
}

async function aboutAsksOnlyWhileItIsOnScreen({ page, url }) {
  await page.goto(url('about'));
  await page.getByTestId('about-cpu').waitFor();
  const hide = (display) => page.evaluate((d) => { document.querySelector('[data-testid="about"]').parentElement.style.display = d; }, display);
  await hide('none');
  await page.waitForTimeout(300);
  const before = await askedOf(page);
  await page.waitForTimeout(2300);
  assert.equal(await askedOf(page), before, 'the agent is asked while the page is not on screen');
  await hide('');
  await page.waitForFunction((n) => Number(document.documentElement.dataset.asked) > n, before, { timeout: 3000 });
}
aboutAsksOnlyWhileItIsOnScreen.colourBlind = true;

async function aboutSaysWhyFiguresAreMissing({ page, url }) {
  for (const [agent, says, link] of [['in-page', /web page may not read/, 'Get the Citadel Agent'], ['older', /too old to read/, 'See its updates']]) {
    await page.goto(`${url('about')}&agent=${agent}`);
    await page.getByTestId('about-missing').getByText(says).waitFor();
    await page.getByRole('link', { name: link }).waitFor();
    assert.ok(await page.getByText('Cores, as this browser says').isVisible(), 'the browser\'s own figure is not shown as the browser\'s');
    assert.equal(await askedOf(page), 0, `an agent that cannot answer (${agent}) is asked`);
    await fits(page);
    await clean(page);
  }
  await page.goto(`${url('about')}&agent=first`);
  await page.getByTestId('about-cpu').getByText('Measuring…').waitFor();
}

async function aboutCopiesWhatItShows({ page, url }) {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copied = text; } } }); });
  await page.goto(url('about'));
  await page.getByTestId('about-cpu').waitFor();
  await page.getByTestId('about-copy').focus();
  await page.keyboard.press('Enter');
  await page.getByText('Copied', { exact: true }).waitFor();
  const shown = await page.getByTestId('about-details').textContent();
  assert.equal(await page.evaluate(() => window.__copied), shown, 'what is copied is not what is shown');
  assert.ok(/^Citadel Workspaces: \S+ \(build \d+\)\nCitadel Agent: 0\.15\.45, running for 3 hours 5 minutes\n/.test(shown), `the details begin "${shown.slice(0, 90)}"`);
  await fits(page);
  await clean(page);
}

async function aboutIsASectionOfSettings({ page, url }) {
  await page.goto(`${url('settings-page')}&as=member&section=about`);
  await page.getByTestId('about-cpu').waitFor();
  await fits(page);
}

async function aboutIsADesktopWindow({ page, url }) {
  for (const look of LOOKS) {
    await page.goto(`${url('desk-about')}&look=${look}`);
    await page.getByTestId('about-cpu').waitFor();
    await fits(page);
    const m = await page.evaluate(() => { const el = document.querySelector('[data-testid="about-window"]'); const b = el.getBoundingClientRect(); return { sideways: el.scrollWidth - el.clientWidth, width: b.width, right: b.right - innerWidth }; });
    assert.ok(m.sideways <= 1 && m.right <= 1 && m.width >= 300, `the window in ${look} is ${JSON.stringify(m)}`);
    await clean(page, '[data-testid="about-window"]');
  }
}

export const ABOUT_CHECKS = { aboutShowsThisComputerLive, aboutAsksOnlyWhileItIsOnScreen, aboutSaysWhyFiguresAreMissing, aboutCopiesWhatItShows, aboutIsASectionOfSettings, aboutIsADesktopWindow };

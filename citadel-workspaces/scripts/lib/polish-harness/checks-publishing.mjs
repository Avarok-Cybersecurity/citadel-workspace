import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { fitProblems, smallTargets } from './mobile-fit-probe.mjs';
import { shell } from '../../../../deploy/tenant-worker/control/publishing/shell.mjs';

/**
 * Home's published page, measured in the real shell (scenarios-publishing): in every state nothing
 * leaves the screen or its card, on a phone each control is 44px and no field zooms the page, and
 * axe finds nothing serious; saving and publishing are two steps a person can see apart; the
 * preview is drawn whole inside its card; and leaving with words unsaved asks first. The page as a
 * visitor sees it, in the shell the workspace's host really answers with (its headers too), runs its
 * script and can be read in both themes, whether or not it says which themes it is made for.
 */
const PHONE = 600;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PAGE = '[data-testid="published-page"]';
const SWITCH = '[data-testid="home-page-switch"]';
const STATES = ['publishing', 'publishing-new', 'publishing-off', 'publishing-differs', 'publishing-editor', 'publishing-reader', 'publishing-long'];

const open = async (page, url, scenario) => {
  await page.goto(url(scenario));
  await page.getByTestId('publish-status').waitFor();
  await settled(page);
};
const type = (page, text) => page.locator('#publish-html').fill(text);

/** What leaves the card it is drawn in, or the page's own column. */
const leavesItsCard = (root) => [...document.querySelectorAll(`${root} > *, ${root} section *`)].filter((el) => el.getClientRects().length > 0 && el.closest('.sr-only') === null).flatMap((el) => {
  const card = el.parentElement.closest('section') ?? document.querySelector(root);
  const a = el.getBoundingClientRect(); const b = card.getBoundingClientRect();
  return a.right > b.right + 1 || a.left < b.left - 1 ? [`${el.dataset.testid ?? el.tagName.toLowerCase()} leaves its card by ${Math.round(Math.max(a.right - b.right, b.left - a.left))}px`] : [];
});

async function assertFits(page, viewport, what) {
  assert.deepEqual(await page.evaluate(leavesItsCard, PAGE), [], what);
  if (viewport.width >= PHONE) return;
  assert.deepEqual(await page.evaluate(fitProblems, 16), [], what);
  for (const root of [PAGE, SWITCH]) assert.deepEqual(await page.evaluate(smallTargets, [root, 44]), [], what);
}

async function thePublishedPageFitsInEveryState({ page, url, viewport }) {
  const found = [];
  for (const scenario of STATES) {
    await open(page, url, scenario);
    await assertFits(page, viewport, scenario);
    const { violations } = await new AxeBuilder({ page }).include(PAGE).include(SWITCH).withTags(WCAG).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) found.push(`${scenario}: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`);
  }
  assert.deepEqual(found, [], found.join(' | '));
}

async function theHistoryOpensInItsCard({ page, url, viewport }) {
  for (const scenario of ['publishing', 'publishing-long']) {
    await open(page, url, scenario);
    await page.getByTestId('publish-history').locator('summary').click();
    await page.getByTestId('publish-event').first().waitFor();
    await settled(page);
    await assertFits(page, viewport, `${scenario}, with its history open`);
    assert.match(await page.getByTestId('publish-event').first().innerText(), /published “/);
  }
}

async function savingIsNotPublishing({ page, url }) {
  await open(page, url, 'publishing-new');
  const status = page.getByTestId('publish-status');
  await type(page, '<h1>Tides</h1>');
  await page.getByTestId('publish-save').click();
  await page.getByText(/^Saved by Mara Lindqvist/).waitFor();
  assert.match(await status.innerText(), /Not published/, 'saving published the page');
  await page.getByTestId('publish-publish').click();
  await page.getByTestId('publish-address').waitFor();
  assert.equal(await status.getAttribute('data-health'), 'Up');
  assert.ok(await page.getByTestId('publish-publish').isDisabled(), 'what is up can be published again');
}
savingIsNotPublishing.colourBlind = true;

async function aPublishThatFailsIsSaidWithItsWayOut({ page, url, viewport }) {
  await open(page, url, 'publishing-refused');
  await page.getByTestId('publish-publish').click();
  const notice = page.getByTestId('recovery-publishing.retry');
  await notice.waitFor();
  await settled(page);
  await assertFits(page, viewport, 'after a publish that failed');
  assert.match(await page.getByTestId('publish-why').innerText(), /anyone on the internet/, 'a publish that failed reads as done');
  await notice.getByTestId('recovery-control-retry').click();
  await page.getByText('This draft is what visitors see now.').waitFor();
  assert.equal(await notice.count(), 0, 'the failure outlives the publish that worked');
  // A save someone else got in before keeps what was typed.
  await open(page, url, 'publishing-changed');
  await type(page, '<h1>Mine</h1>');
  await page.getByTestId('publish-save').click();
  await page.getByTestId('recovery-publishing.reload').waitFor();
  await settled(page);
  await assertFits(page, viewport, 'after a save that was refused');
  assert.equal(await page.locator('#publish-html').inputValue(), '<h1>Mine</h1>');
}
aPublishThatFailsIsSaidWithItsWayOut.colourBlind = true;

async function thePreviewIsDrawnInItsCard({ page, url, viewport }) {
  await open(page, url, 'publishing');
  await page.getByTestId('publish-preview-toggle').click();
  await page.frameLocator('[data-testid="publish-preview"]').getByRole('heading', { name: 'Tidewater Labs' }).waitFor();
  await settled(page);
  await assertFits(page, viewport, 'with the preview open');
  const { width, height } = await page.getByTestId('publish-preview').boundingBox();
  assert.ok(width >= Math.min(300, viewport.width * 0.7) && height >= 300, `the preview is ${Math.round(width)}x${Math.round(height)}`);
}

async function leavingWithWordsUnsavedAsks({ page, url }) {
  await open(page, url, 'publishing');
  await type(page, '<h1>Unsaved</h1>');
  await page.getByTestId('home-page-internal').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('#publish-html').inputValue(), '<h1>Unsaved</h1>', 'Cancel lost what was typed');
  await page.getByTestId('home-page-internal').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await page.getByTestId('internal-page').waitFor();
  assert.equal(await page.getByTestId('home-page-internal').getAttribute('aria-current'), 'page');
}
leavingWithWordsUnsavedAsks.colourBlind = true;

const HOST = 'https://tidewater.work.example/';
const FRAMED = 'https://tidewater.published.example';
const written = (head) => `<!DOCTYPE html><html lang="en"><head><title>x</title>${head}</head><body><h1 id="h">Tides</h1><script>document.body.dataset.ran = 'yes'</script></body></html>`;
/** How dark the page is painted under and in its text: the darkest and the lightest pixel of the heading. */
const extremes = async (page, png) => page.evaluate(async (data) => {
  const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const g = canvas.getContext('2d'); g.drawImage(image, 0, 0);
  const { data: px } = g.getImageData(0, 0, image.width, image.height);
  let low = 255; let high = 0;
  for (let i = 0; i < px.length; i += 4) { const l = (px[i] + px[i + 1] + px[i + 2]) / 3; low = Math.min(low, l); high = Math.max(high, l); }
  return { low, high };
}, png.toString('base64'));

/** What of the strip is cut off, covers something else in it, or is too small to press. */
const stripProblems = () => {
  const strip = document.querySelector('.strip').getBoundingClientRect();
  const parts = [...document.querySelectorAll('.strip p, .strip a')].map((el) => [el.textContent, el.getBoundingClientRect()]);
  const links = [...document.querySelectorAll('.strip a')];
  const phone = innerWidth < 600;
  return [
    ...(document.documentElement.scrollWidth > innerWidth ? ['the shell scrolls sideways'] : []),
    ...(links.map((a) => a.textContent).join() === 'Sign in,Report this page' ? [] : ['its links are not Sign in and Report this page']),
    ...(links[0]?.href === 'https://work.example/' ? [] : ['Sign in does not open the app']),
    ...parts.filter(([, r]) => r.left < strip.left || r.right > strip.right || r.bottom > strip.bottom + 1).map(([text]) => `${text} is cut off`),
    ...parts.flatMap(([a, x], i) => parts.slice(i + 1).filter(([, y]) => x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1).map(([b]) => `${a} covers ${b}`)),
    ...links.filter((a) => a.getBoundingClientRect().height < (phone ? 44 : 32)).map((a) => `${a.textContent} is ${Math.round(a.getBoundingClientRect().height)}px high`),
    ...(strip.height > innerHeight / 5 ? [`the strip is ${Math.round(strip.height)}px of ${innerHeight}`] : []),
  ];
};

async function aVisitorCanReadThePage({ page, viewport }) {
  const answer = await shell({ title: 'Tides', description: '', workspace: 'Tidewater Laboratories for Harbour and Estuary Science', page: HOST, app: 'https://work.example/', origin: FRAMED, frame: `${FRAMED}/` });
  const [body, headers] = [await answer.text(), Object.fromEntries(answer.headers)];
  const heads = { 'made for both themes': '<style>:root{color-scheme:light dark}</style>', 'that names no theme': '' };
  for (const colorScheme of ['light', 'dark']) {
    const visit = await page.context().browser().newContext({ viewport: page.viewportSize(), colorScheme });
    try {
      for (const [what, head] of Object.entries(heads)) {
        const tab = await visit.newPage();
        await tab.route(HOST, (route) => route.fulfill({ status: 200, headers, body }));
        await tab.route(`${FRAMED}/`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: written(head) }));
        await tab.goto(HOST);
        const framed = tab.frameLocator('iframe');
        await framed.locator('body[data-ran="yes"]').waitFor();
        const { low, high } = await extremes(page, await framed.locator('#h').screenshot());
        assert.ok(high - low > 150, `in ${colorScheme}, a page ${what} is painted from ${Math.round(low)} to ${Math.round(high)}: it cannot be read`);
        for (const width of [viewport.width, 320]) {
          await tab.setViewportSize({ width, height: viewport.height });
          assert.deepEqual(await tab.evaluate(stripProblems), [], `the strip at ${width}px in ${colorScheme}`);
        }
        await tab.close();
      }
    } finally {
      await visit.close();
    }
  }
}
// It makes its own visitors, one of each theme.
aVisitorCanReadThePage.colourBlind = true;

export const PUBLISHING_CHECKS = { aVisitorCanReadThePage, thePublishedPageFitsInEveryState, theHistoryOpensInItsCard, savingIsNotPublishing, aPublishThatFailsIsSaidWithItsWayOut, thePreviewIsDrawnInItsCard, leavingWithWordsUnsavedAsks };

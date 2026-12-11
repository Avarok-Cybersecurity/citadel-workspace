import { strict as assert } from 'node:assert';

/**
 * The page is the last thing in the signed-in shell: nothing stands to its right, at any width.
 *
 * The Calendar once had a column there on every page of a wide screen, and was taken out. Every signed-in route is drawn inside this one shell (WorkspaceShell.tsx), so the shell is
 * where such a column would be, whatever it held: measured as the page's right edge on the
 * screen's, and, for something drawn over the page instead, as what is found along that edge.
 */
const WIDE = [1280, 1440, 1920];
const SCENARIOS = ['app-dm', 'app-channel'];

const readEdge = () => {
  const main = document.getElementById('main-content');
  const name = (el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''}${el.ariaLabel ? ` "${el.ariaLabel}"` : ''}`;
  const top = main.getBoundingClientRect().top + parseFloat(getComputedStyle(main).paddingTop);
  const heights = [0.1, 0.3, 0.5, 0.7, 0.9].map((at) => top + (innerHeight - top) * at);
  return {
    screen: innerWidth,
    right: main.getBoundingClientRect().right,
    over: heights.map((y) => document.elementFromPoint(innerWidth - 24, y)).filter((el) => el !== null && !main.contains(el)).map(name),
    after: [...main.parentElement.children].slice([...main.parentElement.children].indexOf(main) + 1).filter((el) => el.getBoundingClientRect().width > 0).map(name),
    button: [...document.querySelectorAll('header button')].map((b) => b.ariaLabel ?? b.textContent.trim()).filter((label) => /calendar/i.test(label)),
  };
};

/** Whatever this device kept from the version that had the column, as its button wrote it. */
const keepPutAway = (value) => new Promise((done, fail) => {
  const open = indexedDB.open('citadel-workspace');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('keyValue', 'readwrite');
    if (value === undefined) {
      const read = tx.objectStore('keyValue').get('calendar.side.putAway');
      tx.oncomplete = () => { open.result.close(); done(read.result); };
    } else {
      tx.objectStore('keyValue').put(value, 'calendar.side.putAway');
      tx.oncomplete = () => { open.result.close(); done(value); };
    }
    tx.onerror = () => fail(tx.error);
  };
});

async function assertPageReachesTheEdge(page, url, widths, scenario, when) {
  await page.goto(url(scenario));
  await page.locator('#main-content').waitFor({ state: 'visible' });
  await page.waitForLoadState('networkidle');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const edge = await page.evaluate(readEdge);
    const where = `${scenario} at ${width}px${when}`;
    assert.ok(Math.abs(edge.right - edge.screen) <= 0.5, `${where}: the page ends at ${edge.right} of ${edge.screen}px, beside ${edge.after.join(', ') || 'nothing'}`);
    assert.deepEqual(edge.after, [], `${where}: the shell draws something after the page`);
    assert.deepEqual(edge.over, [], `${where}: something stands over the page's right edge`);
    assert.deepEqual(edge.button, [], `${where}: the top bar has a way to open one`);
  }
}

async function noPageHasARightHandColumn({ page, url, viewport }) {
  // A phone never had room for the column: there its button opened it over the page.
  const widths = viewport.width >= 1280 ? WIDE : [viewport.width];
  try {
    for (const scenario of SCENARIOS) await assertPageReachesTheEdge(page, url, widths, scenario, '');
    // A member who had it open, and one who had put it away, before they updated.
    for (const putAway of [false, true]) {
      await page.evaluate(keepPutAway, putAway);
      await assertPageReachesTheEdge(page, url, widths, SCENARIOS[0], `, put away: ${putAway}`);
    }
    let kept = true;
    for (let tries = 0; tries < 50 && kept !== undefined; tries += 1) {
      kept = await page.evaluate(keepPutAway, undefined);
      if (kept !== undefined) await page.waitForTimeout(100);
    }
    assert.equal(kept, undefined, 'what the column kept on this device is still there');
  } finally {
    await page.setViewportSize(viewport);
  }
}

export const SHELL_EDGE_CHECKS = { noPageHasARightHandColumn };

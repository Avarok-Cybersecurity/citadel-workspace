import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * What the desktop's looks add, in a real browser: a style chosen from where a person would look
 * for it, taking effect at once with every window left where it was and nothing but the chosen
 * look fetched; Ledge's tasks and Tidy; Altitude's map and its plain version; and a theme from
 * the App Store's shelf on the desktop. What every look must do alike is checks-desktop.mjs.
 */
const phoneOf = (viewport) => viewport.width < 768;
const windowsSrc = `[...document.querySelectorAll('[data-testid^="desk-window-"]')].filter((el) => /^desk-window-\\d+$/.test(el.dataset.testid)).map((el) => { const r = el.getBoundingClientRect(); const g = document.querySelector('.desk-stage').getBoundingClientRect(); return { id: el.dataset.testid, x: Math.round(r.x - g.x), y: Math.round(r.y - g.y), w: Math.round(r.width), h: Math.round(r.height) }; })`;
/** Which looks have a rule in a stylesheet on the page: a look is fetched with its sheet. */
const sheetsSrc = `[...new Set([...document.styleSheets].flatMap((sh) => { try { return [...sh.cssRules]; } catch { return []; } }).flatMap((r) => (r.selectorText ?? '').match(/data-look=["']([a-z]+)["']/)?.[1] ?? []))].sort()`;

async function aStyleIsChosenAtOnceAndKeepsEveryWindow({ page, url, viewport }) {
  await page.goto(`${url('desk-two-windows')}&look=classic`);
  const root = page.locator('[data-testid="desk"], [data-testid="desk-phone"]');
  await root.waitFor();
  await settled(page);
  assert.deepEqual(await page.evaluate(sheetsSrc), ['classic'], 'a look that was not chosen was fetched');
  if (phoneOf(viewport)) {
    // A window covers a phone's ground: the launcher, always at the foot, carries the way in.
    await page.getByTestId('desk-switcher').getByRole('button', { name: 'All apps' }).click();
    const way = page.getByTestId('launcher-style');
    await way.waitFor();
    assert.ok((await way.boundingBox()).height >= 44, 'the launcher\'s way to the styles is under 44px');
    await way.click();
  } else {
    await page.evaluate(() => { window.kept = document.querySelector('[data-testid="desk-window-2"] .desk-body > *'); });
    assert.ok(await page.evaluate(() => window.kept instanceof HTMLElement), 'the window has no content to follow');
    // The ground, where no window stands: under the two of them, left of the taskbar's end.
    const ground = await page.getByTestId('desk-backdrop').boundingBox();
    await page.mouse.click(ground.x + 300, ground.y + ground.height - 30, { button: 'right' });
    await page.getByTestId('desk-ground-style').click();
  }
  const picker = page.getByTestId('desk-style-picker');
  await picker.waitFor();
  await settled(page);
  const before = phoneOf(viewport) ? [] : await page.evaluate(windowsSrc);
  const choices = await picker.getByRole('radio').evaluateAll((els) => els.map((el) => ({ id: el.dataset.testid, on: el.getAttribute('aria-checked'), h: el.getBoundingClientRect().height, preview: el.querySelector('[data-testid^="look-preview-"]')?.getBoundingClientRect().width ?? 0 })));
  assert.deepEqual(choices.map((c) => c.id), ['desk-style-classic', 'desk-style-ledge', 'desk-style-altitude']);
  assert.deepEqual(choices.map((c) => c.on), ['true', 'false', 'false'], 'the style in use is not the one marked');
  assert.ok(choices.every((c) => c.h >= 44 && c.preview >= 100), `a style has no picture of itself or is too small to press: ${JSON.stringify(choices)}`);
  // By keyboard: the styles are one radio group, reached and chosen without a pointer.
  await picker.getByTestId('desk-style-ledge').focus();
  await page.keyboard.press('Enter');
  await page.locator('[data-look="ledge"][data-testid="desk"], [data-look="ledge"][data-testid="desk-phone"]').waitFor();
  assert.equal(await picker.getByTestId('desk-style-ledge').getAttribute('aria-checked'), 'true');
  assert.deepEqual(await page.evaluate(sheetsSrc), ['classic', 'ledge'], 'choosing Ledge fetched something else too');
  if (!phoneOf(viewport)) {
    assert.deepEqual(await page.evaluate(windowsSrc), before, 'a window moved when the style changed');
    assert.ok(await page.evaluate(() => window.kept.isConnected), 'a window\'s content was drawn again from nothing when the style changed');
  }
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
}

async function ledgeGroupsWindowsByTaskAndTidies({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone shows one app at a time: no taskbar to group';
  await page.goto(`${url('desk-four-windows')}&look=ledge`);
  await page.getByTestId('desk-taskbar').waitFor();
  await settled(page);
  const groups = () => page.getByTestId('desk-group').evaluateAll((els) => els.map((el) => ({ name: el.getAttribute('aria-label'), tasks: [...el.querySelectorAll('[data-testid^="desk-task-"]')].map((t) => t.dataset.testid) })));
  assert.ok((await groups()).every((g) => !g.name.startsWith('Task:')), 'windows stand in a task before anyone made one');
  // A window's menu is on its bar, and its bar may be under another window: bring it forward first, as a person would.
  const menuOf = async (id) => {
    const task = page.getByTestId(`desk-task-${id}`);
    if (await task.getAttribute('aria-pressed') !== 'true') await task.click();
    await page.locator(`[data-testid="desk-window-${id}"] .desk-titlebar button`).first().click();
    await page.getByRole('menu').waitFor();
  };
  await menuOf(4);
  await page.getByTestId('desk-window-new-task').click();
  await menuOf(3);
  await page.getByRole('menuitem', { name: /^Put in “/ }).click();
  await settled(page);
  const made = (await groups()).find((g) => g.name.startsWith('Task:'));
  assert.ok(made !== undefined, `no task holds the two windows: ${JSON.stringify(await groups())}`);
  assert.deepEqual([...made.tasks].sort(), ['desk-task-3', 'desk-task-4']);
  // Its name is the person's to give, by keyboard.
  await menuOf(4);
  await page.getByTestId('desk-window-rename-task').click();
  await page.getByTestId('desk-task-name').fill('Launch review');
  // The dialog is the window's child in React though it is drawn outside the desktop: a desktop key pressed in it is the dialog's, and changes nothing behind it.
  const front = () => page.locator('.desk-window[data-active="true"]').getAttribute('data-testid');
  const before = await front();
  await page.keyboard.press('F6');
  await page.keyboard.press('ArrowDown');
  assert.equal(await front(), before, 'F6 in a dialog switched the windows behind it');
  assert.ok(await page.getByTestId('desk-task-rename').isVisible(), 'a desktop key closed the dialog');
  await page.keyboard.press('Enter');
  await page.getByTestId('desk-task-rename').waitFor({ state: 'hidden' });
  assert.ok((await groups()).some((g) => g.name !== null && g.name.includes('Launch review')), `the task is not called by its new name: ${JSON.stringify(await groups())}`);
  // Nothing of who touched a window is shown yet; the room for it is kept.
  assert.equal(await page.locator('[data-desk-slot="presence"]').evaluateAll((els) => els.filter((el) => el.childElementCount > 0 || el.textContent !== '').length), 0, 'a window shows presence nobody reported');
  const tidy = page.getByTestId('desk-tidy');
  assert.ok((await tidy.boundingBox()).height >= 44, 'Tidy is under 44px');
  await tidy.click();
  await settled(page);
  const rects = await page.evaluate(windowsSrc);
  const stage = await page.locator('.desk-stage').boundingBox();
  for (const a of rects) assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= stage.width + 1 && a.y + a.h <= stage.height + 1, `${a.id} is outside the desktop after Tidy: ${JSON.stringify(a)}`);
  // Side by side where each fits, stepped where the room is too small (window-tasks.ts): either way every title bar can be reached.
  const reached = await page.evaluate(() => [...document.querySelectorAll('.desk-window')].map((el) => { const bar = el.querySelector('.desk-titlebar').getBoundingClientRect(); return { id: el.dataset.testid, hit: el.contains(document.elementFromPoint(bar.x + 24, bar.y + bar.height / 2)) }; }));
  assert.deepEqual(reached.filter((r) => !r.hit), [], 'a title bar is under another window after Tidy');
  return undefined;
}

async function altitudeZoomsOutToWhatThePageKnows({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone shows one app at a time: the map is a desktop\'s';
  await page.goto(`${url('desk-four-windows')}&look=altitude`);
  const desk = page.getByTestId('desk');
  await desk.waitFor();
  await settled(page);
  assert.equal(await desk.getAttribute('data-depth'), '0');
  // Every rule that gives the two zooming layers a transition, whatever the person's motion setting lets through.
  const moved = await page.evaluate(() => {
    const rules = (list) => [...list].flatMap((r) => (r.cssRules && !r.selectorText ? rules(r.cssRules) : [r]));
    return [...document.styleSheets].flatMap((sh) => { try { return rules(sh.cssRules); } catch { return []; } })
      .filter((r) => /\.desk-(ground|beyond)\b(?!-)/.test(r.selectorText ?? ''))
      // A shorthand that holds a var() has no longhands to read: take each transition's first word.
      .flatMap((r) => (r.style.transition || r.style.transitionProperty).split(/,(?![^(]*\))/).map((p) => p.trim().split(/\s+/)[0]).filter((p) => p !== ''));
  });
  assert.ok(moved.length >= 2, 'the zoom has no transition of its own');
  assert.ok(moved.every((p) => p === 'transform' || p === 'opacity' || p === 'none'), `the zoom animates ${moved.join(', ')}`);
  const fillOf = (el) => ({ blur: getComputedStyle(el).backdropFilter, alpha: (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? []).map(Number)[3] ?? 1 });
  const glass = await page.locator('[data-testid="desk-window-3"]').evaluate(fillOf);
  assert.ok(glass.blur.includes('blur(') && glass.alpha < 1, `a window is not see-through: ${JSON.stringify(glass)}`);
  await page.getByTestId('desk-zoom-out').click();
  await page.locator('[data-testid="desk"][data-depth="1"]').waitFor();
  await settled(page);
  const at = async () => page.evaluate(() => ({
    groundInert: document.querySelector('[data-testid="desk-ground"]').inert,
    tiles: [...document.querySelectorAll('[data-testid="desk-map"]:not([inert]) [data-testid="desk-tile"]')].map((el) => ({ text: el.innerText.replace(/\s+/g, ' ').trim(), h: el.getBoundingClientRect().height, here: el.dataset.here ?? el.getAttribute('aria-current') })),
  }));
  const one = await at();
  assert.ok(one.groundInert, 'the desktop under the map still takes the keyboard');
  // The first level out is never a map of one card: the desktop is shown among the others of its space.
  assert.ok(one.tiles.length >= 2 && one.tiles.some((t) => t.here === 'true') && one.tiles.every((t) => t.h >= 44), `the space's level shows ${JSON.stringify(one.tiles)}`);
  // A tile says its name and its apps, and nothing nobody told the page: no people, no counts of them, no "active".
  for (const t of one.tiles) assert.ok(!/\b(online|active|people|person|members?|editing|viewing|ago)\b/i.test(t.text), `a tile says something the page was not told: "${t.text}"`);
  await page.getByTestId('desk-zoom-out').click();
  await page.locator('[data-testid="desk"][data-depth="2"]').waitFor();
  await settled(page);
  const two = await at();
  assert.ok(two.tiles.length >= 2, `the parent's level shows ${JSON.stringify(two.tiles)}`);
  for (const t of two.tiles) assert.ok(!/\b(online|active|people|person|members?|editing|viewing|ago)\b/i.test(t.text), `a tile says something the page was not told: "${t.text}"`);
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="desk"][data-depth="1"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="desk"][data-depth="0"]').waitFor();
  assert.equal(await page.evaluate(() => document.querySelector('[data-testid="desk-ground"]').inert), false, 'the desktop is still inert after zooming back in');
  // The plain version, for a weak computer: nothing see-through, nothing blurred.
  await page.goto(`${url('desk-four-windows')}&look=altitude&plain`);
  await page.getByTestId('desk').waitFor();
  await settled(page);
  const plain = await page.locator('[data-testid="desk-window-3"]').evaluate(fillOf);
  assert.ok((plain.blur === 'none' || plain.blur === 'blur(0px)') && plain.alpha === 1, `the plain version is still see-through: ${JSON.stringify(plain)}`);
  return undefined;
}

async function aThemeFromTheShelfIsDrawnOnItsBase({ page, url, viewport }) {
  await page.goto(`${url('desk-two-windows')}&deskTheme=net.avarok.paper`);
  const root = page.locator('[data-look="ledge"][data-testid="desk"], [data-look="ledge"][data-testid="desk-phone"]');
  await root.waitFor();
  await settled(page);
  assert.equal(await root.evaluate((el) => el.style.getPropertyValue('--desk-radius')), '2px', 'the theme\'s numbers are not the ones drawn');
  if (!phoneOf(viewport)) assert.equal(await page.getByTestId('desk-window-2').evaluate((el) => getComputedStyle(el).borderTopLeftRadius), '2px');
  // The App Store's list: each theme with its picture, one of them on the desktop.
  await page.goto(`${url('desk-themes')}&deskTheme=net.avarok.paper`);
  await page.getByTestId('desk-themes').waitFor();
  await settled(page);
  const cards = await page.getByTestId('desk-theme').evaluateAll((els) => els.map((el) => ({ id: el.dataset.theme, on: el.dataset.inUse, use: el.querySelector('[data-testid="desk-theme-use"]').getBoundingClientRect().height, right: el.getBoundingClientRect().right })));
  assert.equal(cards.length, 6);
  assert.deepEqual(cards.filter((c) => c.on === 'true').map((c) => c.id), ['net.avarok.paper']);
  assert.ok(cards.every((c) => c.use >= 44 && c.right <= viewport.width), `a theme's card overhangs or its button is small: ${JSON.stringify(cards)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'the themes scroll sideways');
}

/** Ledge and Altitude say where the desktop is, as a path whose steps go somewhere, and find an app by its name. */
async function theDesktopSaysWhereItIsAndFindsApps({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone shows one app at a time: the launcher is its search';
  for (const look of ['ledge', 'altitude']) {
    await page.goto(`${url('desk-files')}&look=${look}`);
    await page.getByTestId('desk-search-field').waitFor();
    await settled(page);
    const crumbs = await page.locator('[data-testid="desk-crumb"], [data-testid="desk-crumb-here"]').evaluateAll((els) => els.map((el) => ({ text: el.innerText.trim(), h: el.getBoundingClientRect().height, sep: getComputedStyle(el, '::before').content })));
    assert.deepEqual(crumbs.map((c) => c.text.replace(' · desktop', '')), ['Halden Works', 'Operations', 'Incident desk'], `${look}: the path`);
    assert.ok(crumbs.every((c) => c.h >= 44), `${look}: a step of the path is under 44px: ${JSON.stringify(crumbs)}`);
    assert.ok(crumbs.slice(1).every((c) => c.sep.includes('›')), `${look}: the steps of the path have nothing between them`);
    const field = page.getByTestId('desk-search-field');
    assert.ok((await page.getByTestId('desk-search').locator('label').evaluate((el) => el.getBoundingClientRect().height)) >= 44, `${look}: the search is under 44px`);
    await field.fill('zebra');
    assert.match(await page.getByTestId('desk-search-found').innerText(), /No app in this space is called that/);
    await field.press('Escape');
    assert.equal(await field.inputValue(), '', `${look}: Escape did not put the search away`);
    await field.fill('white');
    const found = page.getByTestId('desk-search-item');
    // An app with no picture has its initials before its name; the name is the last line.
    assert.deepEqual((await found.allInnerTexts()).map((t) => t.trim().split('\n').pop()), ['Whiteboard']);
    // What it found is in view and on top: not under a window, not off the desk.
    const onTop = await found.first().evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    assert.ok(onTop, `${look}: what the search found is covered`);
    await field.press('Enter');
    await page.locator('.desk-window[aria-label="Whiteboard"]').waitFor();
    assert.equal(await field.inputValue(), '', `${look}: the search kept what was typed after opening`);
  }
  return undefined;
}

export const DESKTOP_LOOK_CHECKS = { theDesktopSaysWhereItIsAndFindsApps,  aStyleIsChosenAtOnceAndKeepsEveryWindow, ledgeGroupsWindowsByTaskAndTidies, altitudeZoomsOutToWhatThePageKnows, aThemeFromTheShelfIsDrawnOnItsBase };

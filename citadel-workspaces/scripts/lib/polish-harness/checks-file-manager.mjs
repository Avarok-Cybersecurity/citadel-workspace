/**
 * The file manager's geometry, in every state the redesign draws (scenarios-file-manager.jsx):
 * nothing collides or sticks out, every control is a 24px target, the address bar fits its row with the
 * current folder still named, the inspector sits beside the list on a wide screen (a sheet on a phone),
 * the context menu stays on screen, and nothing runs past the window's sides or scrolls sideways.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { checkScenario, collisions, MIN_SIBLING_GAP } from './checks-spacing.mjs';
import { settled, targetsAreBigEnough } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

const READY = '[data-testid="fm-screen"]';
const SCENES = [
  'file-manager', 'file-manager-grid', 'file-manager-inspector', 'file-manager-bulk',
  'file-manager-transfers', 'file-manager-empty', 'file-manager-no-matches', 'file-manager-deep',
];
/** Where the inspector stops being a column and becomes a sheet (useIsMobile). */
const SHEET_BELOW = 768;

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (inner, outer) => inner.x >= outer.x - 1 && inner.y >= outer.y - 1
  && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;

async function openScene(page, url, scene) {
  await page.goto(url(scene));
  await page.locator(READY).waitFor({ state: 'visible' });
  await settled(page);
}

/**
 * Nothing runs past the sides of the window, and nothing scrolls sideways inside it. The page itself cannot
 * scroll (the body clips), so a document-width check passes whatever overflows: content past the edge is
 * simply cut off, and a list wider than its scroller scrolls sideways under a thumb. Both are measured.
 */
const noSidewaysOverflow = (scene) => async ({ page, url }) => {
  await openScene(page, url, scene);
  const { off, scrollers } = await page.locator(READY).evaluate((root) => {
    const W = window.innerWidth;
    const name = (el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}`;
    const all = [root, ...root.querySelectorAll('*')];
    return {
      off: all.map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && (r.right > W + 1 || r.left < -1))
        .map(({ el, r }) => `${name(el)} ${Math.round(r.left)}..${Math.round(r.right)}`),
      scrollers: all.filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${name(el)} scrolls ${el.scrollWidth}px in ${el.clientWidth}px`),
    };
  });
  assert.deepEqual(off, [], `${scene}: past the window's sides: ${off.slice(0, 4).join(' | ')}`);
  assert.deepEqual(scrollers, [], `${scene}: scrolls sideways: ${scrollers.slice(0, 4).join(' | ')}`);
};

/**
 * The address bar fits: its row is on screen, every control in it is inside it, the crumbs do not run
 * under their own edge, and the folder you are in is still named -- collapsing the middle crumbs on a
 * phone must leave the current one readable.
 */
async function addressBarFits({ page, url, viewport }) {
  await openScene(page, url, 'file-manager-deep');
  const bar = page.getByTestId('vfs-address-bar');
  const box = await bar.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 1, `the address bar spans ${Math.round(box.x)}..${Math.round(box.x + box.width)} in ${viewport.width}px`);
  const outside = await bar.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [...el.querySelectorAll('button, nav, [role="group"], [data-testid="vfs-folder-count"]')]
      .map((c) => ({ c, b: c.getBoundingClientRect() }))
      .filter(({ b }) => b.width > 0 && (b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1))
      .map(({ c, b }) => `${c.getAttribute('aria-label') ?? c.dataset.testid ?? c.tagName} ${Math.round(b.left)}..${Math.round(b.right)}`);
  });
  assert.deepEqual(outside, [], `controls outside the address bar: ${outside.join(' | ')}`);
  const crumbs = await page.locator('[data-testid="vfs-address-bar"] nav').evaluate((nav) => ({ scroll: nav.scrollWidth, client: nav.clientWidth }));
  assert.ok(crumbs.scroll <= crumbs.client + 1, `the crumbs are ${crumbs.scroll}px in a ${crumbs.client}px field: they run under its edge`);
  const current = await page.locator('[data-testid="vfs-address-bar"] [aria-current="page"]').boundingBox();
  assert.ok(current !== null && current.width >= 48, `the current folder's crumb is ${current ? Math.round(current.width) : 0}px wide: its name cannot be read`);
}

/**
 * The P2P peer you are browsing is named in full, in the picker or, on a phone, as the path's first step:
 * at 375px the picker was once squeezed to 47px and read "A..", the one place that says whose files these are.
 */
async function peerPickerNamesThePeer({ page, url, viewport }) {
  await openScene(page, url, 'file-manager');
  const name = page.getByTestId(viewport.width < SHEET_BELOW ? 'vfs-breadcrumb-root' : 'storage-peer-picker').locator('span').first();
  const m = await name.evaluate((el) => ({ text: el.textContent, scroll: el.scrollWidth, client: el.clientWidth }));
  assert.ok(m.scroll <= m.client + 1, `the peer picker shows ${m.client}px of "${m.text}", which needs ${m.scroll}px`);
}

/** One item inspected: on a wide screen the inspector is a column beside the list, not over it; on a phone, a sheet. */
async function inspectorLeavesTheListVisible({ page, url, viewport }) {
  await openScene(page, url, 'file-manager-inspector');
  if (viewport.width < SHEET_BELOW) {
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible' });
    const box = await sheet.boundingBox();
    assert.ok(box.x >= -1 && box.x + box.width <= viewport.width + 1, `the inspector sheet spans ${Math.round(box.x)}..${Math.round(box.x + box.width)} in ${viewport.width}px`);
    return;
  }
  const inspector = await page.getByTestId('vfs-inspector').boundingBox();
  const list = await page.getByRole('group', { name: 'Items in this folder' }).boundingBox();
  assert.ok(inspector !== null && list !== null, 'the inspector or the list is not drawn');
  assert.ok(!overlaps(inspector, list), `the inspector ${JSON.stringify(inspector)} covers the list ${JSON.stringify(list)}`);
  assert.ok(inspector.x + inspector.width <= viewport.width + 1, `the inspector runs off the screen to ${Math.round(inspector.x + inspector.width)}px`);
  assert.ok(list.width >= 480, `the list is squeezed to ${Math.round(list.width)}px beside the inspector`);
}

/** A file's context menu opens on screen, every entry is a 24px target, and its labels and shortcut hints do not touch. */
async function contextMenuFits({ page, url, viewport }) {
  await openScene(page, url, 'file-manager');
  // A file, which has the longest menu; the click lands mid-row, as a long-press on a phone does.
  await page.getByTestId('vfs-item-budget.xlsx').click({ button: 'right' });
  const menu = page.getByRole('menu');
  await menu.waitFor({ state: 'visible' });
  await settled(page);
  const box = await menu.boundingBox();
  assert.ok(inside(box, { x: 0, y: 0, width: viewport.width, height: viewport.height }), `the context menu ${JSON.stringify(box)} leaves the ${viewport.width}x${viewport.height} screen`);
  const small = await menu.evaluate((el) => [...el.querySelectorAll('[role="menuitem"]')]
    .map((i) => ({ t: (i.textContent ?? '').trim(), r: i.getBoundingClientRect() }))
    .filter(({ r }) => r.height < 24).map(({ t, r }) => `${t} ${Math.round(r.height)}px`));
  assert.deepEqual(small, [], `context menu entries under 24px: ${small.join(' | ')}`);
  const found = await page.evaluate(collisions, { minGap: MIN_SIBLING_GAP });
  assert.deepEqual(found, [], `with the context menu open: ${found.slice(0, 5).join(' | ')}`);
}

/**
 * New opens again when it is pressed while its menu is still closing, as a second upload straight after a
 * first presses it. The closing menu is held on the page by this check's own stylesheet, so the second press
 * lands inside the close on any machine; without it the window is the animation's 150ms, or one frame under
 * reduced motion, and files-open-in-their-apps.spec.ts met it only on a busy runner.
 */
async function newMenuReopensWhileItIsClosing({ page, url }) {
  await openScene(page, url, 'file-manager');
  await page.addStyleTag({ content: '[role="menu"][data-state="closed"] { animation-duration: 5s !important; }' });
  const trigger = page.getByTestId('vfs-new');
  await trigger.click();
  await page.getByTestId('vfs-new-folder').click({ timeout: 5000 });
  assert.equal(await page.locator('[role="menu"][data-state="closed"]').count(), 1, 'the menu is not on the page while it closes, so this check measures nothing');
  await trigger.click({ timeout: 5000 });
  // Two frames: the press that shut the menu again did so in the same event, so this is not a wait for it.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  assert.equal(await trigger.getAttribute('data-state'), 'open', 'New was pressed while its menu was closing, and the menu is shut: the press did nothing');
  assert.equal(await page.locator('[role="menu"][data-state="open"]').count(), 1, 'New says it is open and no open menu is on the page');
  assert.ok(await page.getByTestId('vfs-new-folder').isVisible(), 'the reopened menu does not offer New folder');
}

/** No serious or critical WCAG 2.2 AA violation -- contrast of every badge and state among them -- in either theme. */
const axeClean = (scene) => async ({ page, url }) => {
  await openScene(page, url, scene);
  const { violations } = await new AxeBuilder({ page }).include(READY).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) => v.nodes.slice(0, 2).map((n) => `${v.id} ${n.target.join(' ')}: ${(n.any[0] ?? n.all[0])?.message ?? ''}`));
  assert.deepEqual(bad, [], `${scene}: ${bad.slice(0, 4).join(' | ')}`);
};

/**
 * On a touch screen at 390px every control of the file manager is a 44px target (the storage switch, the
 * path's crumbs and its "type a path", the view switch were 26 to 32px tall), nothing leaves the screen for
 * it, and no control is drawn over another. A mouse's layout keeps its compact sizes (theBarsStayCompact).
 */
const touchTargetsInTheFileManager = (scene) => async ({ page, url, viewport }) => {
  if (viewport.width >= 500) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const touch = await context.newPage();
    await touch.goto(url(scene));
    await touch.getByTestId('fm-screen').waitFor({ state: 'visible' });
    await touch.getByTestId('vfs-address-bar').waitFor({ state: 'visible' });
    await settled(touch);
    assert.ok(await touch.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the context is not emulating touch, so this check proves nothing');
    const m = await touch.evaluate(() => {
      const seen = (el) => !el.disabled && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('[aria-hidden="true"], .sr-only');
      const controls = [...document.querySelectorAll('[data-testid="fm-screen"] :is(button, a[href], [role="button"], input:not([type="hidden"]):not([type="checkbox"]), select)')].filter(seen)
        .map((el) => ({ name: el.dataset.testid ?? el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 18), r: el.getBoundingClientRect(), el }));
      const small = controls.filter(({ r }) => r.width > 0 && (r.width < 43.5 || r.height < 43.5)).map(({ name, r }) => `${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
      const off = controls.filter(({ r }) => r.left < -0.5 || r.right > innerWidth + 0.5).map(({ name, r }) => `${name} ${Math.round(r.left)}..${Math.round(r.right)}`);
      const over = [];
      for (let a = 0; a < controls.length; a += 1) for (let b = a + 1; b < controls.length; b += 1) {
        const [x, y] = [controls[a], controls[b]];
        if (x.el.contains(y.el) || y.el.contains(x.el)) continue;
        if (x.r.left < y.r.right - 1 && y.r.left < x.r.right - 1 && x.r.top < y.r.bottom - 1 && y.r.top < x.r.bottom - 1) over.push(`${x.name} over ${y.name}`);
      }
      return { small, off, over, sideways: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    assert.deepEqual(m.small, [], `${scene} on a touch screen has targets under 44px`);
    assert.deepEqual(m.off, [], `${scene}: a control leaves the screen`);
    assert.deepEqual(m.over, [], `${scene}: one control is drawn over another`);
    assert.ok(!m.sideways, `${scene} scrolls sideways on a phone`);
  } finally {
    await context.close();
  }
};

/**
 * On a phone the files start within 160px of the screen's top, under two rows of controls (there were
 * five), and the line at the bottom is one line. The filter and the menu hold the rest.
 */
async function thePhonesFilesStartHigh({ page, url, viewport }) {
  if (viewport.width >= SHEET_BELOW) return;
  await openScene(page, url, 'file-manager');
  const list = await page.getByRole('group', { name: 'Items in this folder' }).boundingBox();
  assert.ok(list.y <= 160, `the files start ${Math.round(list.y)}px down`);
  const strip = await page.getByTestId('vfs-status-strip').boundingBox();
  assert.ok(strip.height <= 32, `the status line is ${Math.round(strip.height)}px tall: more than one line`);
  await page.getByTestId('vfs-filter-toggle').click();
  await page.getByRole('searchbox', { name: 'Filter this folder' }).waitFor({ state: 'visible' });
  await page.getByTestId('vfs-more').click();
  const menu = page.getByRole('menu');
  await menu.waitFor({ state: 'visible' });
  await settled(page);
  const box = await menu.boundingBox();
  assert.ok(inside(box, { x: 0, y: 0, width: viewport.width, height: viewport.height }), `the folder's menu ${JSON.stringify(box)} leaves the screen`);
}

/** With a mouse the bars are as compact as they were: the storage switch 30px, a crumb 26px, the path field 34px. */
async function theBarsStayCompactForAMouse({ page, url, viewport }) {
  if (viewport.width < 500) return;
  await page.goto(url('file-manager'));
  await page.getByTestId('vfs-address-bar').waitFor({ state: 'visible' });
  await settled(page);
  const h = async (testid) => Math.round((await page.getByTestId(testid).boundingBox()).height);
  assert.deepEqual([await h('storage-server'), await h('vfs-breadcrumb-root')], [30, 26], 'the bars grew for a mouse');
  assert.equal(Math.round((await page.getByRole('navigation', { name: 'Folder path' }).boundingBox()).height), 34);
}

/**
 * The list follows the room it has, not the window's: beside the sidebar on a 768px tablet it is about 500px
 * wide, and with the desktop's columns the name was 0px wide (live audit D19). The widths are what a 768, 820
 * and 900px window leaves with the sidebar open, then closed. Every name is readable at each
 * width, and From and Modified come back where they fit.
 */
async function aNarrowListStillNamesItsFiles({ page, url, viewport }) {
  await openScene(page, url, 'file-manager');
  for (const width of [viewport.width, 504, 556, 636, 768, 820, 900].filter((w) => w <= viewport.width)) {
    await page.locator(READY).evaluate((el, w) => { el.style.width = `${w}px`; }, width);
    await settled(page);
    const rows = await page.locator('[data-vfs-item]').evaluateAll((els) => els.map((el) => {
      const name = el.querySelector('span.font-medium');
      return { name: name.textContent, width: Math.round(name.getBoundingClientRect().width), columns: [...el.children].filter((c) => c.getBoundingClientRect().width > 0).length };
    }));
    assert.ok(rows.length > 0, 'the list has rows');
    for (const row of rows) assert.ok(row.width >= 120, `at ${width}px "${row.name}" has ${row.width}px for its name`);
    if (width >= 768) assert.ok(rows.some((row) => row.columns >= 4), `at ${width}px From and Modified are hidden though they fit`);
  }
}

/**
 * Beside the sidebar on a tablet the bars are as narrow as a large phone's, though the window is not: whose
 * files these are, and which folder is open, keep their names. The labels gave way last and the peer read "A..".
 */
async function aNarrowBarStillNamesThePlace({ page, url, viewport }) {
  if (viewport.width < 768) return; // a phone has its own bar (thePhonesFilesStartHigh)
  for (const scene of ['file-manager', 'file-manager-deep']) {
    await openScene(page, url, scene);
    for (const width of [504, 556, 636, 768]) {
      await page.locator(READY).evaluate((el, w) => { el.style.width = `${w}px`; }, width);
      await settled(page);
      const names = await page.evaluate(() => [
        ['the peer', '[data-testid="storage-peer-picker"] span'], ['the open folder', '[data-testid="vfs-address-bar"] [aria-current="page"] span'],
      ].map(([what, selector]) => { const el = document.querySelector(selector); return { what, name: el.textContent, width: Math.round(el.getBoundingClientRect().width), needs: el.scrollWidth }; }));
      for (const n of names) assert.ok(n.width >= Math.min(n.needs, 100), `${scene} at ${width}px: ${n.what}, "${n.name}", has ${n.width}px of the ${n.needs}px its name needs`);
      const out = await page.locator(READY).evaluate((el) => { const edge = el.getBoundingClientRect().right; return [...el.querySelectorAll('button')].filter((b) => b.checkVisibility() && b.getBoundingClientRect().right > edge + 0.5).map((b) => b.getAttribute('aria-label') ?? b.textContent); });
      assert.deepEqual(out, [], `${scene} at ${width}px: past the edge: ${out.join(' | ')}`);
    }
  }
}

/**
 * A double-click opens the folder it began on, wherever on the row it lands. The first click selects, the inspector
 * arrives beside the list, and the second click used to land on it (or, in the grid, on the tile that moved there):
 * nothing opened (live audit, 2026-12-26). Clicks are 120ms apart, a person's pace.
 */
async function aDoubleClickOpensWhatItBeganOn({ page, url, viewport }) {
  for (const scene of ['file-manager-clicks', 'file-manager-clicks-grid']) for (const at of [0.1, 0.5, 0.95]) {
    await openScene(page, url, scene);
    const item = page.locator('[data-vfs-item]').filter({ hasText: 'Designs' }).first();
    const box = await item.boundingBox();
    await page.mouse.move(box.x + box.width * at, box.y + box.height / 2);
    for (const clickCount of [1, 2]) { await page.mouse.down({ clickCount }); await page.mouse.up({ clickCount }); await page.waitForTimeout(clickCount === 1 ? 120 : 200); }
    assert.equal(await page.getByTestId('opened').textContent(), '/Designs', `${scene} at ${viewport.width}px, ${at * 100}% along the item`);
  }
}

export const FILE_MANAGER_CHECKS = {
  aDoubleClickOpensWhatItBeganOn,
  aNarrowBarStillNamesThePlace,
  aNarrowListStillNamesItsFiles,
  thePhonesFilesStartHigh,
  theBarsStayCompactForAMouse,
  touchTargetsInTheFileManager: touchTargetsInTheFileManager('file-manager'),
  touchTargetsInTheFileManagerGrid: touchTargetsInTheFileManager('file-manager-grid'),
  touchTargetsInADeepFolder: touchTargetsInTheFileManager('file-manager-deep'),
  touchTargetsWithASelection: touchTargetsInTheFileManager('file-manager-bulk'),
  touchTargetsInAnEmptyFolder: touchTargetsInTheFileManager('file-manager-empty'),
  ...Object.fromEntries(SCENES.flatMap((scene) => [
    [`noCollisionsIn:${scene}`, checkScenario(scene, READY)],
    [`targetsIn:${scene}`, targetsAreBigEnough(scene, READY)],
    [`noSidewaysOverflowIn:${scene}`, noSidewaysOverflow(scene)],
    [`axeCleanIn:${scene}`, axeClean(scene)],
  ])),
  fileManagerAddressBarFits: addressBarFits,
  fileManagerPeerPickerNamesThePeer: peerPickerNamesThePeer,
  fileManagerInspectorLeavesTheListVisible: inspectorLeavesTheListVisible,
  fileManagerContextMenuFits: contextMenuFits,
  fileManagerNewMenuReopensWhileItIsClosing: newMenuReopensWhileItIsClosing,
};

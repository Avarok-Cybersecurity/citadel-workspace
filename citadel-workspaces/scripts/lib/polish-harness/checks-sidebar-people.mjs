/**
 * The merged member row, by geometry (owner-approved sidebar design, revision 2). jsdom has no
 * layout: these are the assertions that see a badge drawn over a name, a clipped role chip, a ⋮ too
 * small to tap, or a tap on the chip that lands on nothing.
 */
import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';
import { escapeClosesTheMenu } from './checks-sidebar-menu-layers.mjs';
import { PHONE } from './checks-sidebar-edge.mjs';

const ROWS = '[data-sidebar="menu-button"][data-testid^="member-row-"]';
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const centre = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/**
 * Name, unread badge, role mark and ⋮ (on your row the scratchpad's icon, in its place) never overlap; the chip is whole; the ⋮ is 24px.
 * Only owners and administrators carry a chip (the owner's decision for the sidebar): a plain member's
 * row has none, and the scenario holds both kinds.
 */
async function aMemberRowKeepsItsPartsApart({ page, url }) {
  await page.goto(url('sidebar-people'));
  const rows = page.locator(ROWS);
  await rows.first().waitFor({ state: 'visible' });
  const count = await rows.count();
  assert.equal(count, 4, `expected the scenario's 4 member rows, found ${count}`);
  const chipOf = (row) => row.locator('[role="img"][data-role]');
  let chips = 0;
  for (let i = 0; i < count; i += 1) {
    const row = rows.nth(i);
    const item = row.locator('xpath=ancestor::li[1]');
    const id = await row.getAttribute('data-testid');
    const rowBox = await row.boundingBox();
    // A row without unread has no badge: ask only when one is drawn, since boundingBox() on a
    // locator that matches nothing waits out the default timeout (30s a row) before it gives up.
    const badge = row.locator('[data-testid^="member-unread-"]');
    const parts = {
      name: await row.getByTestId('member-name').boundingBox(),
      badge: (await badge.count()) > 0 ? await badge.boundingBox() : null,
      chip: (await chipOf(row).count()) > 0 ? await chipOf(row).boundingBox() : null,
      menu: await item.locator('[data-testid^="member-menu-"], [data-testid="member-actions-slot"]').boundingBox(),
    };
    assert.ok(parts.menu.width >= 24 - 0.5 && parts.menu.height >= 24 - 0.5, `${id}'s ⋮ is ${parts.menu.width}x${parts.menu.height}, under 24px`);
    if (parts.chip !== null) {
      chips += 1;
      assert.ok(inside(parts.chip, rowBox), `${id}'s role chip is cut off by its row`);
    }
    const named = Object.entries(parts).filter(([, box]) => box !== null);
    for (let a = 0; a < named.length; a += 1) {
      for (let b = a + 1; b < named.length; b += 1) {
        assert.ok(!overlaps(named[a][1], named[b][1]), `${id}: ${named[a][0]} overlaps ${named[b][0]} (${JSON.stringify(named[a][1])} / ${JSON.stringify(named[b][1])})`);
      }
    }
  }
  assert.ok(chips >= 1 && chips < count, `${chips} of ${count} rows carry a role chip: the scenario should hold an administrator's row and a plain member's`);
  const badge = await page.getByTestId('member-unread-alejandro').innerText();
  assert.ok(badge.startsWith('99+'), `120 unread reads "${badge}", not 99+`);
}

/** A tap on the role chip is a tap on the row; a tap on ⋮ opens the menu, not the chat. */
async function theChipIsPartOfTheRowAndTheMenuIsNot({ page, url }) {
  await page.goto(url('sidebar-people'));
  const row = page.locator(`${ROWS}[data-testid="member-row-alejandro"]`);
  await row.waitFor({ state: 'visible' });
  const chip = centre(await row.locator('[role="img"][data-role]').boundingBox());
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-sidebar="menu-button"]')?.getAttribute('data-testid') ?? null, [chip.x, chip.y]);
  assert.equal(hit, 'member-row-alejandro', 'a tap at the role chip\'s centre does not land on its row');

  await page.getByTestId('member-menu-alejandro').click();
  await page.getByRole('menu').waitFor({ state: 'visible', timeout: 3000 });
  assert.equal(await page.evaluate(() => window.__openedChat ?? null), null, 'the ⋮ opened the chat');
  await escapeClosesTheMenu(page, 'member-menu-alejandro', 'Escape left the member menu open');
  // The control: the row itself does open the chat, so the null above was not a dead hook.
  await row.click();
  assert.equal(await page.evaluate(() => window.__openedChat ?? null), 'alejandro', 'a tap on the row did not open the chat');
}

/** Who goes where: you first, unread, recent, never messaged; the rest under Conversations, contacts last. */
async function eachPersonIsListedOnceInOrder({ page, url }) {
  await page.goto(url('sidebar-people'));
  await page.locator(ROWS).first().waitFor({ state: 'visible' });
  const members = await page.locator(ROWS).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
  assert.deepEqual(members, ['member-row-thomas', 'member-row-alejandro', 'member-row-thomas-mobile', 'member-row-john']);
  const below = await page.locator('[data-sidebar="menu-button"]:is([data-testid^="peer-row-"], [data-testid^="group-row-"])').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
  assert.deepEqual(below, ['group-row-design-sync', 'peer-row-zed', 'peer-row-rosa']);
  assert.equal(await page.getByTestId('member-row-thomas-mobile').getAttribute('aria-current'), 'page', 'the open chat\'s member row is not marked as current');
  assert.equal(await page.getByTestId('no-conversations-yet').count(), 0);
}

/** Forty members show five, four on a phone, and "View all 40"; an account with no conversation says so. */
async function theCapAndTheEmptyLine({ page, url, viewport }) {
  await page.goto(url('sidebar-people-forty'));
  await page.locator(ROWS).first().waitFor({ state: 'visible' });
  assert.equal(await page.locator(ROWS).count(), viewport.width < PHONE ? 4 : 5);
  assert.match(await page.getByTestId('members-view-all').innerText(), /View all 40 members/);
  await page.goto(url('sidebar-people-none'));
  await page.getByTestId('no-conversations-yet').waitFor({ state: 'visible', timeout: 3000 });
}

/** The app's root font is 14px, so its default sidebar is 264px and its narrow one 224px; 256px at a 16px root is the narrow one there. */
const SIDEBARS = [{ root: 16, width: 256 }, { root: 14, width: 264 }, { root: 14, width: 224 }];
const NARROW = '224px';

async function eachSidebar(page, measure) {
  for (const { root, width } of SIDEBARS) {
    await page.evaluate(([r, w]) => {
      document.documentElement.style.fontSize = `${r}px`;
      document.documentElement.style.setProperty('--harness-sidebar', `${w}px`);
    }, [root, width]);
    // Whatever is still moving settles before the width is read.
    await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame += 1) await new Promise((next) => { requestAnimationFrame(next); });
      await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    });
    const drawn = (await page.getByTestId('sidebar-people').boundingBox()).width;
    assert.equal(drawn, width, `the harness sidebar is ${drawn}px, not ${width}px`);
    await measure(`${width}px`);
  }
}

const sameEdge = (edges, what) => {
  const lefts = Object.values(edges);
  assert.ok(Math.max(...lefts) - Math.min(...lefts) <= 0.5, `${what} differ: ${JSON.stringify(edges)}`);
};

/** Every row, people and groups, in both sections: one edge for pictures, one for names, one for ⋮. */
async function everyRowSharesTheSameEdges({ page, url }) {
  for (const scenario of ['sidebar-people', 'sidebar-people-names']) {
    await page.goto(url(scenario));
    await page.locator(ROWS).first().waitFor({ state: 'visible' });
    await eachSidebar(page, async (at) => {
      const rows = await page.locator('[data-sidebar="menu-button"]:is([data-testid^="member-row-"], [data-testid^="peer-row-"], [data-testid^="group-row-"])').evaluateAll((els) => els.map((el) => {
        const left = (selector) => el.querySelector(selector)?.getBoundingClientRect().left ?? null;
        const menu = el.closest('li').querySelector('[data-testid^="member-menu-"], [data-testid^="peer-row-menu-"], [data-testid="member-actions-slot"]');
        const box = menu?.getBoundingClientRect();
        return {
          id: el.getAttribute('data-testid'),
          picture: left('[data-testid^="member-avatar-"], [data-testid="group-avatar"]'),
          name: left('[data-testid="member-name"], [data-testid="peer-name"], [data-testid="group-name"]'),
          menu: box === undefined ? null : box.left + box.width / 2,
          icon: menu?.querySelector('svg')?.getBoundingClientRect().width ?? null,
        };
      }));
      for (const kind of ['member-row-', 'peer-row-', 'group-row-']) {
        assert.ok(rows.some(({ id }) => id.startsWith(kind)), `${scenario} draws no ${kind}`);
      }
      const edge = (part) => Object.fromEntries(rows.map((r) => [r.id, r[part]]));
      for (const part of ['picture', 'name']) {
        for (const [id, left] of Object.entries(edge(part))) assert.notEqual(left, null, `${id} draws no ${part}`);
        sameEdge(edge(part), `${scenario} at ${at}: ${part} edges`);
      }
      const menus = Object.fromEntries(Object.entries(edge('menu')).filter(([, x]) => x !== null));
      assert.ok(Object.keys(menus).some((id) => id.startsWith('peer-row-')), 'no contact row drew its ⋮');
      sameEdge(menus, `${scenario} at ${at}: ⋮ centres`);
      sameEdge(Object.fromEntries(Object.entries(edge('icon')).filter(([, w]) => w !== null)), `${scenario} at ${at}: ⋮ sizes`);
    });
  }
}

/** Sixteen characters, a single-digit badge, a role mark and a ⋮: the name is whole, at every width but the narrow one a person may choose. */
async function aSixteenCharacterNameIsWhole({ page, url, viewport }) {
  await page.goto(url('sidebar-people-names'));
  const row = page.locator(`${ROWS}[data-testid="member-row-alejandro"]`);
  await row.waitFor({ state: 'visible' });
  const name = row.getByTestId('member-name');
  assert.equal((await name.innerText()).length, 16);
  assert.ok((await page.getByTestId('member-unread-alejandro').innerText()).startsWith('3'));
  const cut = (el) => el.scrollWidth - el.clientWidth;
  await eachSidebar(page, async (at) => {
    if (at === NARROW) return;
    // A phone's drawer is 304px, or 86% of a narrower screen (sidebar.tsx): its larger pictures are not drawn in 256px.
    if (at === '256px' && viewport.width < 768) return;
    const short = await name.evaluate(cut);
    assert.ok(short <= 0, `"Alejandro Torres" is cut by ${short}px in a ${at} sidebar`);
  });
}

const ANY_ROW = '[data-sidebar="menu-button"]:is([data-testid^="member-row-"], [data-testid^="peer-row-"], [data-testid^="group-row-"], [data-testid="members-view-all"])';

/** One line: every row as tall as every other, the name one line high, and only the name ever cut. */
async function measureThinRows(page, scenario, height) {
  await page.locator(ROWS).first().waitFor({ state: 'visible' });
  await eachSidebar(page, async (at) => {
    const rows = await page.locator(ANY_ROW).evaluateAll((els) => els.map((el) => {
      const box = el.getBoundingClientRect();
      const name = el.querySelector('[data-testid$="-name"]');
      const cut = [...el.querySelectorAll('[role="img"], [data-testid^="member-unread-"]')].filter((part) => {
        const b = part.getBoundingClientRect();
        return b.left < box.left - 0.5 || b.right > box.right + 0.5 || part.scrollWidth > part.clientWidth + 1;
      }).map((part) => part.getAttribute('aria-label') ?? part.textContent);
      return { id: el.getAttribute('data-testid'), height: box.height, lines: name === null ? 1 : name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight), cut };
    }));
    for (const row of rows) {
      assert.ok(Math.abs(row.height - height) <= 0.5, `${scenario} at ${at}: ${row.id} is ${row.height}px tall, not ${height}px`);
      assert.ok(row.lines <= 1.1, `${scenario} at ${at}: ${row.id}'s name takes ${row.lines} lines`);
      assert.deepEqual(row.cut, [], `${scenario} at ${at}: ${row.id} cuts a badge`);
    }
  });
}

/** 36px with a mouse on a wide screen; 44px on a phone, and on a wide screen with a finger. */
async function everyRowIsOneThinLine({ page, url, viewport }) {
  const scenarios = ['sidebar-people', 'sidebar-people-names', 'sidebar-people-via', 'sidebar-people-forty'];
  for (const scenario of scenarios) {
    await page.goto(url(scenario));
    await measureThinRows(page, scenario, viewport.width < 768 ? 44 : 36);
  }
  if (viewport.width < 768 || page.context().browser().browserType().name() !== 'chromium') return;
  const touch = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const finger = await touch.newPage();
    await finger.goto(url('sidebar-people-via'));
    await measureThinRows(finger, 'sidebar-people-via under a finger', 44);
  } finally { await touch.close(); }
}

/** Your scratchpad's icon: its words alone under the pointer, beside your name on keyboard focus; on no other row. */
async function yourScratchpadIsAnIconWithWords({ page, url }) {
  await page.goto(url('sidebar-people-via'));
  const row = page.getByTestId('member-row-thomas');
  await row.waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('own-scratchpad-mark').count(), 1);
  assert.equal(await page.getByText(/scratchpad|avarok/i).count(), 0, 'a row still writes out the scratchpad or where access comes from');
  const tip = page.getByRole('tooltip');
  await row.getByTestId('own-scratchpad-mark').hover();
  await tip.waitFor({ state: 'attached', timeout: 3000 });
  assert.equal(await tip.textContent(), 'Your scratchpad');
  // In steps: the tooltip stays open for a pointer that may be on its way to it, and one jump is one event.
  await page.mouse.move(8, 780, { steps: 8 });
  await tip.waitFor({ state: 'detached', timeout: 3000 });
  // Focus from the keyboard: land on the next control, then Shift+Tab back onto the row.
  await page.getByTestId('member-row-thomas-mobile').focus();
  // Safari's plain Tab skips buttons; Option+Tab is how its keyboard users reach them.
  await page.keyboard.press(page.context().browser().browserType().name() === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
  assert.ok(await row.evaluate((el) => el === document.activeElement), 'Shift+Tab did not reach your row');
  await page.waitForFunction(() => /Thomas Braun.*Your scratchpad/.test(document.querySelector('[role="tooltip"]')?.textContent ?? ''), null, { timeout: 3000 });
}

export const SIDEBAR_PEOPLE_CHECKS = { everyRowIsOneThinLine, yourScratchpadIsAnIconWithWords, everyRowSharesTheSameEdges, aSixteenCharacterNameIsWhole, aMemberRowKeepsItsPartsApart, theChipIsPartOfTheRowAndTheMenuIsNot, eachPersonIsListedOnceInOrder, theCapAndTheEmptyLine };

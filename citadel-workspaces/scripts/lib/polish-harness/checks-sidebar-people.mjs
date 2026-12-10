/**
 * The merged member row, by geometry (owner-approved sidebar design, revision 2). jsdom has no
 * layout: these are the assertions that see a badge drawn over a name, a clipped role chip, a ⋮ too
 * small to tap, or a tap on the chip that lands on nothing.
 */
import { strict as assert } from 'node:assert';

const ROWS = '[data-sidebar="menu-button"][data-testid^="member-row-"]';
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const centre = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** Name, unread badge, role chip and ⋮ never overlap; the chip is whole; the ⋮ is 24px; the row 44px. */
async function aMemberRowKeepsItsPartsApart({ page, url }) {
  await page.goto(url('sidebar-people'));
  const rows = page.locator(ROWS);
  await rows.first().waitFor({ state: 'visible' });
  const count = await rows.count();
  assert.equal(count, 4, `expected the scenario's 4 member rows, found ${count}`);
  for (let i = 0; i < count; i += 1) {
    const row = rows.nth(i);
    const item = row.locator('xpath=ancestor::li[1]');
    const id = await row.getAttribute('data-testid');
    const rowBox = await row.boundingBox();
    assert.ok(rowBox.height >= 44 - 0.5, `${id} is ${rowBox.height}px tall, under 44px`);
    // A row without unread has no badge: ask only when one is drawn, since boundingBox() on a
    // locator that matches nothing waits out the default timeout (30s a row) before it gives up.
    const badge = row.locator('[data-testid^="member-unread-"]');
    const parts = {
      name: await row.getByTestId('member-name').boundingBox(),
      badge: (await badge.count()) > 0 ? await badge.boundingBox() : null,
      chip: await row.locator('[role="img"][data-role]').boundingBox(),
      menu: await item.locator('[data-testid^="member-menu-"], [data-testid="member-actions-slot"]').boundingBox(),
    };
    assert.ok(parts.menu.width >= 24 - 0.5 && parts.menu.height >= 24 - 0.5, `${id}'s ⋮ is ${parts.menu.width}x${parts.menu.height}, under 24px`);
    assert.ok(inside(parts.chip, rowBox), `${id}'s role chip is cut off by its row`);
    const named = Object.entries(parts).filter(([, box]) => box !== null);
    for (let a = 0; a < named.length; a += 1) {
      for (let b = a + 1; b < named.length; b += 1) {
        assert.ok(!overlaps(named[a][1], named[b][1]), `${id}: ${named[a][0]} overlaps ${named[b][0]} (${JSON.stringify(named[a][1])} / ${JSON.stringify(named[b][1])})`);
      }
    }
  }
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
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached', timeout: 3000 });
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

/** Forty members show five and "View all 40"; an account with no conversation says so. */
async function theCapAndTheEmptyLine({ page, url }) {
  await page.goto(url('sidebar-people-forty'));
  await page.locator(ROWS).first().waitFor({ state: 'visible' });
  assert.equal(await page.locator(ROWS).count(), 5);
  assert.match(await page.getByTestId('members-view-all').innerText(), /View all 40 members/);
  await page.goto(url('sidebar-people-none'));
  await page.getByTestId('no-conversations-yet').waitFor({ state: 'visible', timeout: 3000 });
}

/** The app's root font is 14px, so its default sidebar (16rem) is 224px; 256px is that at a 16px root. */
const SIDEBARS = [{ root: 16, width: 256 }, { root: 14, width: 224 }];

async function eachSidebar(page, measure) {
  for (const { root, width } of SIDEBARS) {
    await page.evaluate(([r, w]) => {
      document.documentElement.style.fontSize = `${r}px`;
      document.documentElement.style.setProperty('--harness-sidebar', `${w}px`);
    }, [root, width]);
    // Reduced motion makes every change a 0.01ms transition: it lands a frame later, not at once.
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

/** Sixteen characters, a single-digit badge, a role chip and a ⋮: the name is whole, the "via" line gives way. */
async function aSixteenCharacterNameIsWhole({ page, url }) {
  await page.goto(url('sidebar-people-names'));
  const row = page.locator(`${ROWS}[data-testid="member-row-alejandro"]`);
  await row.waitFor({ state: 'visible' });
  const name = row.getByTestId('member-name');
  assert.equal((await name.innerText()).length, 16);
  assert.ok((await page.getByTestId('member-unread-alejandro').innerText()).startsWith('3'));
  const cut = (el) => el.scrollWidth - el.clientWidth;
  await eachSidebar(page, async (at) => {
    const short = await name.evaluate(cut);
    assert.ok(short <= 0, `"Alejandro Torres" is cut by ${short}px in a ${at} sidebar`);
    assert.ok(await row.getByTestId('member-access-via').evaluate(cut) > 0, 'the long "via" line is not the one that gives way');
  });
}

export const SIDEBAR_PEOPLE_CHECKS = { everyRowSharesTheSameEdges, aSixteenCharacterNameIsWhole, aMemberRowKeepsItsPartsApart, theChipIsPartOfTheRowAndTheMenuIsNot, eachPersonIsListedOnceInOrder, theCapAndTheEmptyLine };

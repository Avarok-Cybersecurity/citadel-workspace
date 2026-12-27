import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

/**
 * Members and roles is one section of Settings with three views. People is a table on a wide screen
 * (person, role, spaces, more; every cell under its heading) and a list on a phone: the Spaces column
 * is left out, each row keeps the person, their role and "more" inside the screen, and nothing
 * scrolls sideways. A role is changed in its row. Roles and Invitations open in place: no dialog.
 * Measured in the real shell (scenarios-settings), by bounding box.
 */
const PHONE = 600;
const TOUCH_TARGET = 44;
const at = (url, as = 'owner', view = null) => `${url('settings-page')}&as=${as}&section=members${view === null ? '' : `&view=${view}`}`;

const table = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const shown = (el) => el.getClientRects().length > 0;
  const rows = [...document.querySelectorAll('[data-testid="people-table"] [role="row"]')];
  const cellsOf = (row) => [...row.children].filter(shown).map(box);
  const section = document.querySelector('[data-testid="settings-section"]');
  return {
    headings: [...rows[0].querySelectorAll('[role="columnheader"]')].filter(shown).map((h) => h.textContent),
    header: cellsOf(rows[0]),
    people: rows.slice(1).map((row) => ({
      name: row.querySelector('[data-person-name]')?.textContent ?? '', cells: cellsOf(row), row: box(row),
      nameCut: (() => { const n = row.querySelector('[data-person-name]'); return n.scrollWidth > n.clientWidth + 1; })(),
      role: row.querySelector('[role="combobox"], [data-testid^="person-role-"]')?.textContent?.trim() ?? '',
      more: row.querySelector('[data-testid^="person-more-"]') ? box(row.querySelector('[data-testid^="person-more-"]')) : null,
      picker: row.querySelector('[role="combobox"]') ? box(row.querySelector('[role="combobox"]')) : null,
    })),
    section: box(section),
    sideways: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, section.scrollWidth - section.clientWidth, document.querySelector('[data-testid="people-table"]').scrollWidth - document.querySelector('[data-testid="people-table"]').clientWidth),
    dialogs: document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length,
  };
};

async function peopleAreATableThenAList({ page, url, viewport }) {
  await page.goto(at(url));
  await page.getByTestId('person-row-noor').waitFor();
  await settled(page);
  const t = await page.evaluate(table);
  assert.equal(t.dialogs, 0, 'Members and roles opened a dialog');
  assert.deepEqual(t.people.map((p) => p.name), ['Mara Lindqvist', 'Jonas Abel', 'Priya Raman', 'Teo Vance', 'Ines Duarte', 'Noor Haddad']);
  assert.ok(t.sideways <= 1, `the people scroll sideways by ${t.sideways}px at ${viewport.width}px`);
  const wide = viewport.width >= PHONE;
  assert.deepEqual(t.headings.map((h) => h.trim()).filter(Boolean), wide ? ['Person', 'Role', 'Spaces', 'More'] : ['Person', 'Role', 'More'], `the columns are ${t.headings.join(', ')}`);
  for (const p of t.people) {
    // Every cell starts under its heading: one grid for the header and the rows.
    p.cells.forEach((cell, i) => assert.ok(Math.abs(cell.left - t.header[i].left) <= 1, `${p.name}'s column ${i + 1} starts at ${Math.round(cell.left)}px, its heading at ${Math.round(t.header[i].left)}px`));
    assert.ok(p.row.left >= t.section.left - 1 && p.row.right <= Math.min(viewport.width, t.section.right) + 1, `${p.name}'s row runs to ${Math.round(p.row.right)}px in ${viewport.width}px`);
    for (const part of [p.picker, p.more]) if (part) assert.ok(part.right <= viewport.width + 0.5 && part.left >= 0, `a control of ${p.name}'s row is off the screen (${Math.round(part.left)}..${Math.round(part.right)})`);
    assert.ok(p.role.length > 0, `${p.name}'s role is not shown`);
  }
  // At phone width the name keeps enough room to be read whole for these people.
  assert.deepEqual(t.people.filter((p) => p.nameCut).map((p) => p.name), [], 'these names are cut off');
  if (wide) {
    const spaces = await page.getByTestId('person-spaces-priya').innerText();
    assert.equal(spaces, 'Engineering, Platform reliability', `Priya's spaces read "${spaces}"`);
    assert.equal(await page.getByTestId('person-spaces-mara').innerText(), 'All');
  }
}

/** A role is changed in the row, from the keyboard: the picker opens under it and lists what may be handed out. */
async function aRoleIsChangedInTheRow({ page, url, viewport }) {
  await page.goto(at(url));
  const picker = page.getByRole('combobox', { name: 'Role for priya' });
  await picker.waitFor();
  await settled(page);
  await picker.focus();
  await page.keyboard.press('Enter');
  const options = page.getByRole('option');
  await options.first().waitFor();
  assert.deepEqual((await options.allInnerTexts()).map((t) => t.trim()), ['Owner', 'Admin', 'Member', 'Reviewers', 'Guest'], 'the picker does not list the roles an owner may hand out');
  const list = await page.getByRole('listbox').boundingBox();
  assert.ok(list.x >= 0 && list.x + list.width <= viewport.width + 0.5, `the role list runs ${Math.round(list.x)}..${Math.round(list.x + list.width)} in ${viewport.width}px`);
  await page.keyboard.press('Escape');
  await page.getByRole('listbox').waitFor({ state: 'detached' });
  const returned = await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Role for priya', undefined, { timeout: 3000 }).then(() => true, () => false);
  assert.ok(returned, `closing the picker left focus on ${await page.evaluate(() => document.activeElement?.tagName)}`);
}

/** Someone who administers but is below the Owner sees the Owner's role as text, and their own row has no "more". */
async function aRoleYouMayNotChangeIsText({ page, url }) {
  await page.goto(at(url, 'admin'));
  await page.getByTestId('person-row-mara').waitFor();
  await settled(page);
  assert.equal(await page.getByTestId('person-row-mara').getByRole('combobox').count(), 0, 'an admin is offered the Owner\'s role to change');
  assert.match(await page.getByTestId('person-role-mara').innerText(), /^Owner/);
  assert.equal(await page.getByTestId('person-more-jonas').count(), 0, 'your own row offers "more"');
  assert.equal(await page.getByTestId('person-more-priya').count(), 1);
}

/** Roles and Invitations are views of the same section; with a finger every control in each is 44px. */
async function theOtherViewsOpenInPlace({ page, url, viewport }) {
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: viewport.width < PHONE });
  try {
    const p = await context.newPage();
    await p.goto(at(url));
    await p.getByTestId('members-view-roles').click();
    await p.getByTestId('permission-row-EditMdx').waitFor();
    await settled(p);
    const small = [];
    const measure = () => p.evaluate((min) => [...document.querySelectorAll('[data-testid="settings-section"] :is(a, button, [role="tab"])')]
      .filter((el) => el.tabIndex >= 0 && !el.disabled && !el.matches('[role="checkbox"], [role="switch"]') && el.getClientRects().length > 0)
      .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width < min || r.height < min)
      .map(({ el, r }) => `${el.dataset.testid ?? el.textContent.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`), TOUCH_TARGET);
    assert.equal(await p.locator('[role="dialog"]').count(), 0, 'the roles opened a dialog');
    assert.equal(await p.getByTestId('people-table').count(), 0, 'the people are still drawn under the roles');
    if (viewport.width < PHONE) small.push(...await measure());
    await p.getByTestId('invite-people').click();
    await p.getByTestId('invitations-view').waitFor();
    await settled(p);
    assert.equal(await p.getByTestId('invite-people').count(), 0, '"Invite people" is offered on the view it leads to');
    assert.equal(await p.getByTestId('members-view-invitations').getAttribute('aria-pressed'), 'true');
    if (viewport.width < PHONE) small.push(...await measure());
    const sideways = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(sideways <= 1, `Invitations scrolls sideways by ${sideways}px`);
    assert.deepEqual(small, [], `under 44px with a finger: ${small.join(', ')}`);
  } finally {
    await context.close();
  }
}

/**
 * Beside the sidebar and the settings list a tablet leaves this table about 220px, and with the desktop's
 * columns every name was 0px wide (live audit D19). Names stay readable, the role stays reachable.
 */
async function aTabletStillNamesThePeople({ page, url, viewport }) {
  if (viewport.width < 768) return;
  try {
    for (const width of [768, 820, 900]) for (const open of [true, false]) {
      await page.setViewportSize({ width, height: viewport.height });
      await page.goto(at(url));
      await page.getByTestId('people-table').waitFor({ state: 'visible' });
      // The app remembers the sidebar, so the last case's choice is still standing here.
      const isOpen = await page.getByTestId('settings-page').evaluate((el) => el.getBoundingClientRect().left > 150);
      if (isOpen !== open) await page.getByTestId('sidebar-toggle').click();
      await page.waitForFunction((shown) => (document.querySelector('[data-testid="settings-page"]').getBoundingClientRect().left > 150) === shown, open);
      const rows = await page.locator('[data-testid^="person-row-"]').evaluateAll((els) => els.map((el) => {
        const [person, role] = el.querySelectorAll('[role="cell"]');
        const name = person.querySelector('[data-person-name]');
        return { name: Math.round(name.getBoundingClientRect().width), whole: name.scrollWidth <= name.clientWidth, role: Math.round(role.getBoundingClientRect().width), over: el.scrollWidth - el.clientWidth };
      }));
      assert.ok(rows.length > 0, 'the table has people');
      for (const row of rows) assert.ok((row.name >= 80 || (row.whole && row.name > 0)) && row.role >= 100 && row.over <= 0, `${width}px, sidebar ${open ? 'open' : 'closed'}: ${JSON.stringify(row)}`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

export const MEMBERS_CHECKS = { aTabletStillNamesThePeople, peopleAreATableThenAList, aRoleIsChangedInTheRow, aRoleYouMayNotChangeIsText, theOtherViewsOpenInPlace };

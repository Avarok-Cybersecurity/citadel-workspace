/**
 * The files opened last hang under Files, in the real shell (scenarios-space-day, `files=1`).
 *
 * #433 added Apps after Files, and the recent files, drawn after the whole menu, then sat under Apps.
 * Files is now the sidebar's last row, under Conversations, and its files are inside its row. Each file says
 * whose it is (files are stored relative to a target user as well as a path): a picture at the row's right,
 * the member list's size, and the person in the row's name; after it, the control that takes the file off
 * the list, 24px, 44px on a phone, revealed on hover where there is hover and always shown on a touch
 * screen. At 390 the name truncates first. Measured by bounding box: nothing a row draws leaves the row or
 * the sidebar, and nothing in it overlaps.
 */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

const PHONE = 600;
const ROWS = '[data-testid="recent-files"] [data-sidebar="menu-button"]';
const show = (b) => `${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)}`;

async function openWithFiles(page, url, viewport) {
  await page.goto(`${url('space-day')}&tab=chat&files=1`);
  if (viewport.width < PHONE) await page.getByTestId('sidebar-toggle').click();
  const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
  await nav.locator(ROWS).nth(2).waitFor({ state: 'visible' });
  // The roster arrives after the drawer mounts; its pictures are the size the files' are compared with.
  await nav.locator('[data-testid^="member-row-"] [data-testid^="member-avatar-"]').first().waitFor({ state: 'visible' });
  await settled(page);
  return nav;
}

/** Files is a group of its own, after Conversations; the files are inside Files' row, below it, and not in Apps'. */
async function recentFilesHangUnderFiles({ page, url, viewport }) {
  const nav = await openWithFiles(page, url, viewport);
  const read = await nav.evaluate((el, rows) => {
    const box = (n) => { const b = n.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left }; };
    const top = el.querySelector('[data-testid="files-section"] [data-sidebar="menu"]');
    const items = [...top.children].filter((n) => n.matches('[data-sidebar="menu-item"]'));
    const label = (li) => li.querySelector(':scope > [data-sidebar="menu-button"]')?.textContent.trim();
    const list = el.querySelector('[data-testid="recent-files"]');
    const filesRow = el.querySelector('[data-testid="file-manager-button"]');
    const appsRow = el.querySelector('[data-testid="sidebar-apps"]');
    return {
      order: items.map(label),
      afterConversations: [...el.querySelectorAll('[data-sidebar="group-label"]')].some((h) => h.textContent.trim() === 'Conversations'
        && (h.compareDocumentPosition(filesRow) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
      inFiles: filesRow.closest('[data-sidebar="menu-item"]').contains(list),
      inApps: appsRow.closest('[data-sidebar="menu-item"]').contains(list),
      files: box(filesRow), apps: box(appsRow), firstFile: box(el.querySelector(rows)),
    };
  }, ROWS);
  assert.deepEqual(read.order, ['Files'], `the files group reads ${read.order.join(', ')}`);
  assert.ok(read.afterConversations, 'Files is not after Conversations');
  assert.ok(read.inFiles && !read.inApps, `the recent files are ${read.inApps ? 'under Apps' : 'not under Files'}`);
  assert.ok(read.apps.bottom <= read.files.top + 0.5, 'Apps is not above Files');
  assert.ok(read.firstFile.top >= read.files.bottom - 0.5 && read.firstFile.left > read.files.left, 'the first file does not hang below and inside Files');
}

/**
 * Every row names whose file it is and draws their picture at its right, as big as a member's, then its
 * remove control; the name gives way first, and nothing leaves the row, the sidebar or the window.
 */
async function eachRecentFileSaysWhose({ page, url, viewport }) {
  const nav = await openWithFiles(page, url, viewport);
  for (const name of ["Untitled (11).png, Dana E's files", 'Untitled (11).png, your files', "Quarterly-harbour-tide-forecast-review-final-with-comments.pdf, Priya Raman's files"]) {
    assert.equal(await nav.getByRole('button', { name, exact: true }).count(), 1, `no row is named "${name}"`);
  }
  const m = await nav.evaluate((el, rows) => {
    const r = (n) => n.getBoundingClientRect();
    const side = r(el);
    const member = el.querySelector('[data-testid^="member-row-"] [data-testid^="member-avatar-"]');
    return {
      side: { left: side.left, right: side.right }, sideOverflow: el.scrollWidth - el.clientWidth,
      member: member && r(member).width,
      rows: [...el.querySelectorAll(rows)].map((row) => {
        const name = row.querySelector('[data-testid="recent-file-name"]');
        const pic = row.querySelector('[data-testid="recent-file-owner"] [data-testid^="member-avatar-"]');
        const item = row.closest('[data-sidebar="menu-item"]');
        const remove = item.querySelector(':scope > [data-testid="recent-file-remove"]');
        return { row: r(row), item: r(item), name: r(name), pic: pic && r(pic), remove: remove && r(remove), cut: name.scrollWidth > name.clientWidth + 0.5, label: name.textContent };
      }),
    };
  }, ROWS);
  assert.ok(m.member !== null, 'no member row draws a picture to compare the files\' pictures with');
  assert.ok(m.sideOverflow <= 0, `the sidebar scrolls sideways by ${m.sideOverflow}px`);
  const target = viewport.width < PHONE ? 44 : 24;
  for (const { row, item, name, pic, remove, cut, label } of m.rows) {
    assert.ok(pic, `${label}: no picture of whose file it is`);
    assert.ok(remove, `${label}: no control takes it off the list`);
    assert.ok(Math.abs(pic.width - pic.height) < 0.5 && Math.abs(pic.width - m.member) < 0.5, `${label}: the picture is ${show(pic)}, a member's is ${m.member}px`);
    assert.ok(name.right <= pic.left + 0.5, `${label}: the name ${show(name)} runs into the picture ${show(pic)}`);
    assert.ok(pic.right <= remove.left + 0.5, `${label}: the picture ${show(pic)} runs into the remove control ${show(remove)}`);
    assert.ok(item.right - remove.right <= 6 && remove.top >= item.top - 0.5 && remove.bottom <= item.bottom + 0.5, `${label}: the remove control ${show(remove)} does not end the row ${show(item)}`);
    assert.ok(remove.width >= target - 0.5 && remove.height >= target - 0.5, `${label}: the remove control is ${show(remove)}, under ${target}px`);
    for (const [what, b] of [['row', row], ['remove control', remove]]) {
      assert.ok(b.left >= m.side.left - 0.5 && b.right <= m.side.right + 0.5 && b.right <= viewport.width + 0.5, `${label}: the ${what} ${show(b)} leaves the sidebar`);
    }
    if (viewport.width < PHONE) assert.ok(row.height >= 44, `${label}: the row is ${Math.round(row.height)}px tall on a phone`);
  }
  const long = m.rows.find((x) => x.label.startsWith('Quarterly'));
  assert.ok(long.cut, 'the long name is drawn whole, so nothing proves it gives way before the picture');
}

/**
 * The remove control is never out of reach: where the pointer can hover (index.css, .reveal-on-hover) it is
 * hidden until its row is hovered, and shown then; on a touch screen it is always shown. Either way it removes.
 */
async function removeIsReachable({ page, url, viewport }) {
  const nav = await openWithFiles(page, url, viewport);
  // One row and its own control: two rows share this file name, so the control is found inside the row hovered.
  const name = 'Untitled (11).png, your files';
  const item = nav.locator('[data-testid="recent-file"]', { has: page.getByRole('button', { name, exact: true }) });
  const remove = item.getByTestId('recent-file-remove');
  const opacity = () => remove.evaluate((n) => Number(getComputedStyle(n).opacity));
  const hovers = await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
  if (hovers) {
    assert.equal(await opacity(), 0, 'the remove control shows on a row nobody points at, so the hover below proves nothing');
    await item.getByRole('button', { name, exact: true }).hover();
    await settled(page);
  }
  await page.waitForFunction((el) => Number(getComputedStyle(el).opacity) === 1, await remove.elementHandle(), { timeout: 2_000 })
    .catch(() => undefined);
  assert.equal(await opacity(), 1, `the remove control is not shown${hovers ? ' on a hovered row' : ' on a touch screen'} (viewport ${viewport.width}px)`);
  const before = await nav.locator(ROWS).count();
  await remove.click();
  await page.waitForFunction(([rows, n]) => document.querySelectorAll(rows).length === n - 1, [ROWS, before]);
}

export const SIDEBAR_RECENT_FILES_CHECKS = { recentFilesHangUnderFiles, eachRecentFileSaysWhose, removeIsReachable };

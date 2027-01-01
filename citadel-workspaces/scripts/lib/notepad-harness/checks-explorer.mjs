/** The same card, asked for in the file explorer: it grows from the file there onto the desktop, and the explorer stays. */
import { box, card, choose, desktop, field, icon, saved, still, until } from './drive.mjs';

const NAME = 'Shopping.txt';

export async function growsFromTheExplorer({ page, origin, v, query, check, shot }) {
  if (v.phone) return;
  await desktop(page, origin, query);
  await still(page);
  await icon(page, 'Plans').dblclick();
  const files = page.locator('.fx');
  await files.waitFor();
  await files.getByRole('button', { name: 'Operations - Incident desk' }).last().click();
  const row = files.locator(`[data-key$="/${NAME}"]`);
  await row.waitFor();
  await still(page);
  await row.click({ button: 'right' });
  await page.getByTestId('vfs-as-widget').waitFor();
  await still(page);
  await shot('explorer-menu');
  await choose(page, 'Show as a widget');
  await field(card(page, NAME)).waitFor();
  await still(page);
  await shot('explorer-card');
  const at = await box(card(page, NAME));
  check(at.w > 200 && await icon(page, NAME).count() === 0 && await files.isVisible(), `it stands on the desktop in place of its icon, the explorer still open (${JSON.stringify(at)})`);
  await files.getByRole('button', { name: /^Close/ }).or(page.getByRole('button', { name: /^Close/ })).first().click();
  await field(card(page, NAME)).click();
  await page.keyboard.type('Belts ');
  check((await until(() => saved(page, NAME), (t) => t.includes('Belts'))).includes('Belts'), 'and is written in as any other');
}

/** What its tools do, in the desktop's bar: each row is there because it does something. */
export async function filesHasItsMenus({ page, origin, v, query, check, shot }) {
  await desktop(page, origin, query);
  await still(page);
  const files = page.locator('.fx');
  const chosen = async (menu, row) => {
    await still(page);
    if (v.phone) {
      await page.getByTestId('desk-phone-menus').tap();
      await page.getByRole('button', { name: menu, exact: true }).tap();
      await still(page);
      await shot(`files-${menu}`);
      await page.getByRole('button', { name: row }).first().tap();
      return;
    }
    await page.getByTestId('desk-bar').getByRole('menuitem', { name: menu, exact: true }).click();
    await page.getByRole('menuitem', { name: row }).or(page.getByRole('menuitemradio', { name: row })).or(page.getByRole('menuitemcheckbox', { name: row })).first().waitFor();
    await still(page);
    await shot(`files-${menu}`);
    await page.getByRole('menuitem', { name: row }).or(page.getByRole('menuitemradio', { name: row })).or(page.getByRole('menuitemcheckbox', { name: row })).first().click();
  };
  if (v.phone) await icon(page, 'Plans').tap(); else await icon(page, 'Plans').dblclick();
  await files.waitFor();
  const title = () => page.evaluate(() => document.querySelector('[data-testid="files-title"]')?.textContent?.trim() ?? '');
  await chosen('Go', /^Up/);
  check((await until(() => files.innerText(), (t) => t.includes('Standup.txt'))).includes('Standup.txt'), `Go, Up goes up (${await title()})`);
  await chosen('View', v.phone ? /^Group by date/ : /^As icons/);
  const grid = await until(() => files.locator('.fx-grid, [data-view="grid"]').count(), (n) => n > 0, v.phone ? 200 : 4000);
  await still(page);
  await shot('files-icons');
  if (v.phone) check(grid === 0 && await files.getByText('Today', { exact: true }).count() === 0, 'View, Group by date takes the days away; a phone has the list alone');
  else check(grid > 0, 'View, As icons shows icons');
  await chosen('File', /^Close/);
  await files.waitFor({ state: 'detached' });
  check(true, 'File, Close closes it');
}

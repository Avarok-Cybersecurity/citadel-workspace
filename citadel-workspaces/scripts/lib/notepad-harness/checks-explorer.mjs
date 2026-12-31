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

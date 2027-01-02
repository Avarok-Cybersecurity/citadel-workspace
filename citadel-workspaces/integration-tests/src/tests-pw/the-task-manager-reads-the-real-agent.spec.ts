/**
 * The Task Manager beside an app that really runs: Notepad, which this stack's server puts in
 * every workspace. This computer's memory comes from this stack's own agent, and is held against
 * what the kernel says where that agent runs, which a page cannot read. Notepad's memory comes
 * from the worker it runs in. Suspended from there, it holds none.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { adminMemberTest } from '../fixtures/multi-user.fixture.js';
import { memoryOfTheAgentsComputer } from '../lib/agent-computer.js';
import { opensFromStart, opensTheDesktop } from '../lib/desk.js';
import { createOffice } from '../lib/index.js';

const OFFICE: string = `Tasks ${Date.now()}`;
/** A round of readings is a second apart; the rest is for a busy runner. */
const READ_MS: number = 45_000;
/** A measured number above zero, in a unit of memory. */
const SOME_MEMORY: RegExp = /^(?!0(\.0+)? )[\d.]+ (KB|MB|GB)$/;

const notepad = (page: Page, kind: 'running' | 'suspended'): Locator => page.locator(`[data-testid="tm-row"][data-kind="${kind}"]`).filter({ hasText: 'Notepad' });
/** The figure of the page that is open: its column stands first. */
const first = (row: Locator): Locator => row.locator('.tm-c').first();
const inGigabytes = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

adminMemberTest('memory, CPU and disk are read, and an app holds memory until it is suspended', async ({ admin: { page, username } }) => {
  adminMemberTest.setTimeout(300_000);
  expect(await createOffice(page, username, OFFICE), `the admin should create "${OFFICE}"`).toBe(true);
  await opensTheDesktop(page, username, OFFICE);
  await opensFromStart(page, { appId: 'net.avarok.notepad' });
  await opensFromStart(page, { own: 'task-manager' });

  // This computer, by the agent. The browser knows how many cores there are, and not how much memory.
  const computer: Locator = page.getByTestId('tm-foot').locator('.tm-figs[data-group="0"]');
  await expect(computer.locator('.tm-fig').filter({ hasText: 'This computer' }).locator('dd')).toHaveText(inGigabytes(memoryOfTheAgentsComputer()), { timeout: READ_MS });
  await expect(computer.locator('.tm-fig').filter({ hasText: 'In use' }).locator('dd')).toHaveText(SOME_MEMORY);
  await expect(page.getByTestId('tm-tile-mem')).toContainText(/of [\d.]+ GB$/);
  await expect(page.getByTestId('tm-tile-cpu')).toContainText(/[\d.]+ %of all \d+ cores$/, { timeout: READ_MS });
  await expect(page.getByTestId('tm-tile-disk')).toContainText(/[\d.]+ (B|KB|MB|GB)of [\d.]+ (MB|GB|TB)$/, { timeout: READ_MS });

  const running: Locator = notepad(page, 'running');
  await expect(running, 'the list should show the app without a scroll').toBeInViewport({ ratio: 1 });
  await expect(first(running)).toHaveText(SOME_MEMORY, { timeout: READ_MS });
  await page.getByTestId('tm-tile-cpu').click();
  await expect(first(running)).toHaveText(/^[\d.]+ %$/, { timeout: READ_MS });
  await page.getByTestId('tm-tile-mem').click();

  await running.locator('.tm-rb').click();
  await page.getByTestId('tm-act-suspend').click();
  await expect(first(notepad(page, 'suspended'))).toHaveText('Freed', { timeout: READ_MS });
  await expect(running).toHaveCount(0);
});

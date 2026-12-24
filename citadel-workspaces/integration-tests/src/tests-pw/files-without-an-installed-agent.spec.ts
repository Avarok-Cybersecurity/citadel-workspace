/**
 * Someone whose browser runs the agent itself exchanges files with someone who installed it, and
 * neither can tell: each file arrives whole, downloads as the original under its own name, and a
 * second file of the same name is a second file.
 *
 * Switching between the two agents is proved by the agent's own suite, which has an agent to stop
 * and start (citadel-internal-service-wasm-agent/e2e/files-handover.mjs): here one agent serves
 * every spec, and a handover would put this browser's identity on it.
 */
import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { createUserSession, type UserSession } from '../fixtures/multi-user.fixture.js';
import { openConversation } from '../lib/index.js';
import { verifiedServer, withoutInstalledAgent, type VerifiedServer } from '../lib/no-installed-agent.js';
import { openSendDialog } from '../lib/transfer-io.js';
import { openChatFromMemberList } from './messaging-trust-helpers.js';
import { test } from '../fixtures/answered-test.js';

/** `size` bytes that repeat nowhere a chunk does, so a chunk out of place shows. */
function content(size: number, seed: number): Buffer {
  const bytes: Buffer = Buffer.alloc(size);
  for (let i: number = 0, x: number = seed; i < size; i += 1) {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    bytes[i] = x >>> 16;
  }
  return bytes;
}

async function send(page: Page, name: string, buffer: Buffer): Promise<void> {
  expect(await openSendDialog(page), 'the send dialog opens from the composer\'s "+"').toBe(true);
  await page.getByRole('dialog').locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  await page.getByTestId('file-send').click();
}

/** Accepts the first offer, and every later one by itself. */
async function alwaysAccept(page: Page): Promise<void> {
  const ask: Locator = page.getByTestId('always-accept-dialog');
  await expect(ask).toBeVisible({ timeout: 180_000 });
  await ask.getByTestId('always-accept-yes').click();
  await expect(ask).toHaveCount(0);
}

async function downloads(page: Page, nth: number, name: string, whole: Buffer): Promise<void> {
  const open: Locator = page.getByTestId('file-transfer-open').nth(nth);
  await expect(open).toBeVisible({ timeout: 180_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), open.click()]);
  expect(file.suggestedFilename()).toBe(name);
  expect(Buffer.compare(await readFile(await file.path()), whole), `${name} (${nth}) is the original`).toBe(0);
}

test('files go both ways between an installed agent and one inside the page', async () => {
  test.setTimeout(900_000);
  const installed: UserSession = await createUserSession('installed');
  const { stop, ...workspace }: VerifiedServer = await verifiedServer();
  const inPage: UserSession = await createUserSession('inpage', { prepare: withoutInstalledAgent, ...workspace });
  try {
    await openChatFromMemberList(installed.page, inPage.username);
    await expect(installed.page.getByTestId('p2p-message-input')).toHaveAttribute('placeholder', /^Message [^—]*$/, { timeout: 180_000 });
    expect(await openConversation(inPage.page, inPage.username, installed.username), 'the other side opens the chat').toBe(true);

    const first: Buffer = content(3 * 1024 * 1024 + 7, 1);
    const second: Buffer = content(40_001, 2);
    for (const [from, to] of [[installed, inPage], [inPage, installed]] as const) {
      await test.step(`${from === installed ? 'installed to in-page' : 'in-page to installed'}`, async (): Promise<void> => {
        await send(from.page, 'plans.bin', first);
        await alwaysAccept(to.page);
        await downloads(to.page, 0, 'plans.bin', first);
        // The same name again: both stay, and each entry gives its own.
        await send(from.page, 'plans.bin', second);
        await downloads(to.page, 1, 'plans.bin', second);
        await downloads(to.page, 0, 'plans.bin', first);
      });
    }

    await test.step('what the page received is still there after a reload', async (): Promise<void> => {
      await inPage.page.reload({ waitUntil: 'commit', timeout: 60_000 });
      await openChatFromMemberList(inPage.page, installed.username);
      await downloads(inPage.page, 0, 'plans.bin', first);
      await downloads(inPage.page, 1, 'plans.bin', second);
    });
  } finally {
    await inPage.browser.close();
    await installed.browser.close();
    stop();
  }
});

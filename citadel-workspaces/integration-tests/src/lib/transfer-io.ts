/**
 * The browser side of test:file-transfer: what the sender's agent answered, what the receiver
 * downloaded, and what the receiver's FILES list shows. The verdict over these is pure, in
 * transfer-verdict.ts.
 */
import { readFile } from 'node:fs/promises';
import type { Download, Locator, Page, WebSocket } from 'playwright';
import { isVisibleWithin, sleep } from './utils.js';
import { sendRefusalIn } from './transfer-verdict.js';
import { controlledContentSelector, requireExactlyOne } from './menu-scope.js';

export interface SendRefusals {
  /** Every refusal the agent sent this page so far, oldest first. */
  readonly all: () => readonly string[];
}

/** Install before the send: records each SendFileRequestFailure the page receives. */
export function watchSendRefusals(page: Page): SendRefusals {
  const seen: string[] = [];
  page.on('websocket', (ws: WebSocket): void => {
    ws.on('framereceived', ({ payload }: { payload: string | Buffer }): void => {
      const refusal: string | null = sendRefusalIn(typeof payload === 'string' ? payload : payload.toString('utf8'));
      if (refusal !== null) seen.push(refusal);
    });
  });
  return { all: (): readonly string[] => [...seen] };
}

/** Open the chat's send dialog, the way a person does. */
export async function openSendDialog(page: Page): Promise<boolean> {
  // Sending a file is a row of the composer's "+".
  await page.getByTestId('composer-add').click();
  await page.getByTestId('p2p-send-file').click();
  if (!(await isVisibleWithin(page.getByRole('dialog'), 10000))) return false;
  return page.getByRole('dialog').locator('input[type="file"]').waitFor({ state: 'attached', timeout: 10000 }).then(() => true, () => false);
}

/**
 * The receiver chooses Download from the completed bubble's menu and the browser downloads it:
 * the bytes come from the receiver's agent over ReadPulledFileChunk. Null when no download came.
 *
 * The menu, not a click on the file: a click opens the file in the app registered for its
 * extension, and a .txt opens in Citadel Docs (a-received-file-opens-in-its-app.test.tsx). Only a
 * file no app opens downloads on a click, as the picture does in
 * a-received-picture-opens-and-downloads.spec.ts.
 */
export async function downloadReceived(page: Page, fileName: string, withinMs: number): Promise<Uint8Array | null> {
  const menu: Locator = page.locator('[data-testid="file-transfer-bubble"][data-transfer-state="complete"]')
    .filter({ hasText: fileName }).getByTestId('chat-file-menu');
  if (!(await isVisibleWithin(menu, withinMs))) return null;
  try {
    requireExactlyOne(await menu.count(), `${fileName}: the menu button`);
    await menu.click();
    await menu.and(page.locator('[aria-expanded="true"]')).waitFor({ state: 'attached', timeout: withinMs });
    const content: string = controlledContentSelector(await menu.getAttribute('aria-controls'), fileName);
    const item: Locator = page.locator(content).getByTestId('chat-file-download');
    await item.waitFor({ state: 'visible', timeout: withinMs });
    requireExactlyOne(await item.count(), `${fileName}: the Download item`);
    const [download]: [Download, void] = await Promise.all([page.waitForEvent('download', { timeout: withinMs }), item.click({ timeout: withinMs })]);
    return new Uint8Array(await readFile(await download.path()));
  } catch (error: unknown) {
    console.log(`  ${fileName}: no download: ${String(error)}`);
    return null;
  }
}

/**
 * The receiver's FILES list as displayed, top to bottom, once it shows `count` rows or
 * `withinMs` has passed: the list reloads on transfer events, so an early read is not its answer.
 */
export async function sidebarFileNames(page: Page, count: number, withinMs: number): Promise<string[]> {
  const items: Locator = page.getByTestId('files-section').locator('[data-testid^="file-item-"] span.truncate');
  const until: number = Date.now() + withinMs;
  while ((await items.count()) < count && Date.now() < until) await sleep(500);
  return (await items.allTextContents()).map((name: string): string => name.trim());
}

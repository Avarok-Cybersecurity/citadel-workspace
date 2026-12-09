/**
 * The browser side of test:file-transfer: what the sender's agent answered, what the receiver
 * downloaded, and what the receiver's FILES list shows. The verdict over these is pure, in
 * transfer-verdict.ts.
 */
import { readFile } from 'node:fs/promises';
import type { Download, Locator, Page, WebSocket } from 'playwright';
import { isVisibleWithin, sleep } from './utils.js';
import { sendRefusalIn } from './transfer-verdict.js';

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
  await page.getByTestId('p2p-send-file').click();
  if (!(await isVisibleWithin(page.getByRole('dialog'), 10000))) return false;
  return page.getByRole('dialog').locator('input[type="file"]').waitFor({ state: 'attached', timeout: 10000 }).then(() => true, () => false);
}

/**
 * The receiver clicks the completed file in its bubble and the browser downloads it, as in
 * a-received-picture-opens-and-downloads.spec.ts: the bytes come from the receiver's agent
 * over ReadPulledFileChunk. Null when no download came.
 */
export async function downloadReceived(page: Page, fileName: string, withinMs: number): Promise<Uint8Array | null> {
  const open: Locator = page.locator('[data-testid="file-transfer-bubble"][data-transfer-state="complete"]')
    .filter({ hasText: fileName }).getByTestId('file-transfer-open');
  if (!(await isVisibleWithin(open, withinMs))) return null;
  try {
    const [download]: [Download, void] = await Promise.all([page.waitForEvent('download', { timeout: withinMs }), open.click()]);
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

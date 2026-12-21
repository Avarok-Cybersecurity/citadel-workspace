/**
 * Forgets that an installed agent ever answered in this browser: the record the page writes on the
 * first answer (src/lib/loopback-wt/answered-record.mjs), which outranks every other sign that one
 * lives here. A spec whose page earlier reached the stack's agent otherwise plays a device that has
 * an installed agent, and is told to open it from the menu bar instead of being offered the download.
 *
 * Only an existing database is opened: opening a missing one would create it without its store, and
 * the page's own upgrade (version 1) would then never run.
 */
import type { Page } from '@playwright/test';
import { ANSWERED_RECORD } from '../../../src/lib/loopback-wt/answered-record.mjs';
import { config } from './config.js';

export async function forgetInstalledAgentAnswered(page: Page): Promise<void> {
  if (new URL(page.url()).origin !== new URL(config.BASE_URL).origin) {
    await page.goto(config.BASE_URL, { waitUntil: 'commit', timeout: 60_000 });
  }
  await page.evaluate(async ({ db, store, key }: { db: string; store: string; key: string }): Promise<void> => {
    const known: IDBDatabaseInfo[] = await indexedDB.databases();
    if (!known.some((info: IDBDatabaseInfo) => info.name === db)) return;
    await new Promise<void>((resolve, reject) => {
      const open: IDBOpenDBRequest = indexedDB.open(db);
      open.onerror = (): void => reject(open.error ?? new Error(`could not open ${db}`));
      open.onsuccess = (): void => {
        const database: IDBDatabase = open.result;
        if (!database.objectStoreNames.contains(store)) { database.close(); resolve(); return; }
        const tx: IDBTransaction = database.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = (): void => { database.close(); resolve(); };
        tx.onerror = (): void => reject(tx.error ?? new Error(`could not forget ${key}`));
      };
    });
  }, ANSWERED_RECORD);
}

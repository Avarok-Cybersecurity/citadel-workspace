/**
 * What is typed and not sent, over closing the browser's window, on a real engine: its IndexedDB, its
 * Web Locks and its sealing. The chat has no agent (scenarios-notices.jsx 'notices-kept').
 */
import { strict as assert } from 'node:assert';
import { banner, bubble, composer, DRAFT, open, send, TEXT } from './unsent-steps.mjs';

/** ORDINARY_SEND_MS (lib/chat/unsent-messages.ts), with room for the message to be made. */
const ASKED_AFTER_MS = 3_500;
const SCENARIO = 'notices-kept';

/** Everything this browser keeps for the page, as bytes read as text, and the keys it is under. */
const onTheDevice = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const asked = indexedDB.open('citadel-workspace');
  asked.onerror = () => reject(asked.error);
  asked.onsuccess = () => {
    const store = asked.result.transaction('keyValue').objectStore('keyValue');
    const [keys, values] = [store.getAllKeys(), store.getAll()];
    values.onsuccess = () => {
      asked.result.close();
      const read = (v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? new TextDecoder('latin1').decode(v) : Object.prototype.toString.call(v) === '[object Object]' ? Object.values(v).map(read).join() : String(v));
      resolve({ keys: keys.result.filter((k) => k.startsWith('kept-text:')), text: values.result.map(read).join() });
    };
  };
}));

async function closingLosesNothing({ page, url }) {
  const context = page.context();
  await open(page, url, SCENARIO);
  await send(page);
  await composer(page).fill(DRAFT);
  await page.waitForTimeout(ASKED_AFTER_MS);
  assert.match(await banner(page).innerText(), /A message hasn't been sent yet\. It is kept on this device\./);
  const kept = await onTheDevice(page);
  assert.deepEqual(kept.keys, ['kept-text:key', 'kept-text:of:1@home.example.com:12400']);
  assert.ok(!kept.text.includes(TEXT) && !kept.text.includes(DRAFT), 'what was typed is on the device in the clear');

  // Another window meanwhile: the message stays with the one that has it.
  const beside = await context.newPage();
  await open(beside, url, SCENARIO);
  await beside.waitForTimeout(1_000);
  assert.equal(await bubble(beside).count(), 0, 'a message is offered in two windows');
  await beside.close();

  // Playwright's WebKit does not close a page it runs `beforeunload` in, so the event is asked itself.
  const asks = await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  assert.equal(asks, false, 'the browser would ask about text that is kept');
  await page.close();

  const again = await context.newPage();
  await open(again, url, SCENARIO);
  await bubble(again).waitFor({ state: 'visible' });
  assert.equal(await bubble(again).count(), 1);
  await again.waitForFunction((draft) => document.querySelector('[data-testid="chat-composer"] textarea')?.value === draft, DRAFT);
  await again.getByRole('button', { name: /retry/i }).first().waitFor({ state: 'visible' });
}

async function aBrowserThatKeepsNothingSaysSoOnce({ page, url }) {
  const noSealing = () => { SubtleCrypto.prototype.encrypt = async () => { throw new DOMException('refused', 'OperationError'); }; };
  await page.addInitScript(noSealing);
  await open(page, url, SCENARIO);
  await composer(page).fill(DRAFT);
  const said = (at) => at.getByText('This browser can\'t keep unsent messages.', { exact: false });
  await said(page).waitFor({ state: 'visible' });
  assert.deepEqual((await onTheDevice(page)).keys.filter((k) => k !== 'kept-text:key'), []);
  const next = await page.context().newPage();
  await next.addInitScript(noSealing);
  await open(next, url, SCENARIO);
  await composer(next).fill(DRAFT);
  await next.waitForTimeout(1_000);
  assert.equal(await said(next).count(), 0);
}

export const KEPT_CHECKS = {
  'closing the window loses nothing typed': closingLosesNothing,
  'a browser that cannot seal keeps nothing and says so once': aBrowserThatKeepsNothingSaysSoOnce,
};

/**
 * What check-pwa-push.mjs drives a browser with: the app's own wake seal (public/wake-seal/, the
 * binary the tenant seals with), this device's wake key as the page asks the worker for it, the
 * notifications the worker has shown, and a poll.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The tenant's half: the loader and binary from public/wake-seal/, in Node. */
export async function tenantSeal(appRoot) {
  await import(pathToFileURL(resolve(appRoot, 'public/wake-seal/wake-seal.js')).href);
  return globalThis.CitadelWakeSeal.instantiate(readFileSync(resolve(appRoot, 'public/wake-seal/wake_seal.wasm')));
}

/**
 * Real signed notices (citadel-wake-notice tests/fixture_notices, the fixture the worker's unit
 * tests read), as bytes: `verifyingKey`, `catchUp`, `wake`, `unsigned`, `forged`, ...; and the
 * device they are signed for, `deviceId`.
 */
export function signedNotices(appRoot) {
  const hex = JSON.parse(readFileSync(resolve(appRoot, 'src/lib/push/__tests__/fixtures/signed-notices.json'), 'utf8'));
  return Object.fromEntries(Object.entries(hex).map(([name, value]) => [name, name.endsWith('Id') ? value : Uint8Array.from(Buffer.from(value, 'hex'))]));
}

/** In the page: the fixture server's wake key handed to the worker for the fixture device, as registering does (wake-anchor.ts). */
export const trustFixtureServer = (page, notices) => page.evaluate(async ({ deviceId, verifyingKey }) => {
  const registration = await navigator.serviceWorker.ready;
  const channel = new MessageChannel();
  const answer = new Promise((resolve) => { channel.port1.onmessage = (event) => resolve(event.data); });
  registration.active.postMessage({ type: 'citadel-wake-anchor', deviceId, verifyingKey: Uint8Array.from(verifyingKey) }, [channel.port2]);
  return answer;
}, { deviceId: notices.deviceId, verifyingKey: Array.from(notices.verifyingKey) });

/** A push's payload as the tenant sends it: `notice` sealed to `publicKey`, as bytes. */
export const sealedPayload = (seal, publicKey, notice) =>
  seal.seal(publicKey, notice, crypto.getRandomValues(new Uint8Array(seal.SEAL_RANDOM_LEN)));

/** In the page: the wake key's public half, asked of the active worker as push-browser.ts asks (wake-key.ts). */
export const wakeKeyOf = async (page) => Uint8Array.from(await page.evaluate(async () => {
  const registration = await navigator.serviceWorker.ready;
  const channel = new MessageChannel();
  const answer = new Promise((resolve) => { channel.port1.onmessage = (event) => resolve(event.data); });
  registration.active.postMessage({ type: 'citadel-wake-key' }, [channel.port2]);
  const data = await answer;
  if (!data.publicKey) throw new Error(`the worker answered ${JSON.stringify(data)}`);
  return Array.from(data.publicKey);
}));

export const notifications = (page) => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.ready;
  return (await registration.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data }));
});

export const closeNotifications = (page) => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.ready;
  for (const n of await registration.getNotifications()) n.close();
});

export async function until(probe, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
}

export async function waitForServer(origin) {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(origin)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`preview did not start on ${origin}`);
}

/**
 * Whether the app's worker is activated in `page` within 20 s. Not `serviceWorker.ready` alone:
 * that resolves as soon as the worker is `activating`, while its activate handler still runs.
 */
export const activates = (page) => page.evaluate(() => Promise.race([
  navigator.serviceWorker.ready.then(({ active: worker }) => new Promise((settle) => {
    const check = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') settle(worker.state === 'activated');
    };
    worker.addEventListener('statechange', check);
    check();
  })),
  new Promise((r) => setTimeout(() => r(false), 20_000)),
]));

/** The worker registration's states and whether it controls the page, for a failure's detail. */
export const workerState = (page) => page.evaluate(async () => {
  const r = await navigator.serviceWorker.getRegistration();
  return { active: r?.active?.state ?? null, waiting: r?.waiting?.state ?? null, installing: r?.installing?.state ?? null, controlled: Boolean(navigator.serviceWorker.controller) };
}).catch((err) => ({ unreadable: String(err).split('\n')[0] }));

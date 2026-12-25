import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * Two pages pair over a QR code read by a camera. The new device's page draws its code on a
 * canvas; the check copies those pixels into a canvas whose captureStream() is the approving
 * page's camera (getUserMedia), so the approving page decodes a real image of a real code with
 * the browser's BarcodeDetector or the bundled decoder. The drop box answers from here, by the
 * worker's rules (write-once slots, deleted on first read), and records every write. A handover
 * leg also carries the new primary's proof through the `done` slot to the approving page.
 */
export const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
let legs = 0;

export async function accessible(page, where) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.equal(blocking.length, 0, `${where}: ${blocking.map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join(' | ')}`);
}

/**
 * Every visible button and summary is at least 44px each way and inside the viewport. The one
 * exception is every dialog's corner X (ui/dialog.tsx `.tap-target`), held app-wide to WCAG 2.2's
 * 24px floor; these dialogs also put a 44px Close or Cancel in their footer.
 */
export async function touchSized(page, viewport, where) {
  // One snapshot, not a count and then a query per control: the device list re-renders when its
  // reload settles, and a control counted before that was gone by the time its box was asked for.
  const controls = await page.evaluate(() => [...document.querySelectorAll('button, summary')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; })
    .map((el, i) => { const r = el.getBoundingClientRect(); return { name: el.textContent?.trim() || `control ${i}`, min: el.classList.contains('tap-target') ? 24 : 44, box: { x: r.x, y: r.y, width: r.width, height: r.height } }; }));
  for (const { name, min, box } of controls) {
    assert.ok(box.width >= min && box.height >= min, `${where}: "${name}" is ${box.width}x${box.height}`);
    assert.ok(inside(box, { x: 0, y: 0, ...viewport }), `${where}: "${name}" leaves the viewport`);
  }
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= viewport.width, `${where}: the page is ${width}px wide in a ${viewport.width}px viewport`);
}

/** The camera this page asks for: a canvas showing whatever QR image `__feedQr` was given. */
function fakeCamera() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 480;
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  let image = null;
  window.__feedQr = (dataUrl) => new Promise((done) => { const i = new Image(); i.onload = () => { image = i; done(); }; i.src = dataUrl; });
  setInterval(() => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 480, 480); if (image) g.drawImage(image, 40, 40, 400, 400); }, 100);
  // On the prototype: WebKit hands the page a different MediaDevices object than an init script sees.
  Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { configurable: true, value: async () => canvas.captureStream(10) });
}

async function dropBox(context, { tamperHello, tamperDone, refuseDone }) {
  const slots = new Map();
  const written = new Set();
  const writes = [];
  const doneLooks = { count: 0 };
  const handler = async (route) => {
    const request = route.request();
    const [, digest, slot] = /\/pair\/v1\/([0-9a-f]{64})\/(offer|hello|grant|done)$/.exec(new URL(request.url()).pathname) ?? [];
    if (!slot) return route.fulfill({ status: 400, json: { error: 'malformed-request' } });
    const key = `${digest}/${slot}`;
    if (request.method() === 'PUT') {
      if (refuseDone && slot === 'done') return route.fulfill({ status: 400, json: { error: 'malformed-request' } });
      if (written.has(key)) return route.fulfill({ status: 409, json: { error: 'already-written' } });
      let body = request.postDataBuffer();
      if ((tamperHello && slot === 'hello') || (tamperDone && slot === 'done')) body = Buffer.from(body.map((b) => b ^ 1));
      written.add(key);
      slots.set(key, body);
      writes.push(slot);
      return route.fulfill({ status: 201, json: { stored: slot } });
    }
    if (slot === 'done') doneLooks.count += 1;
    const body = slots.get(key);
    slots.delete(key);
    if (!body) return route.fulfill({ status: 404, json: { error: 'not-found' } });
    return route.fulfill({ status: 200, contentType: 'application/octet-stream', body });
  };
  await context.route(/\/pair\/v1\//, handler);
  return { writes, doneLooks, close: () => context.unroute(/\/pair\/v1\//, handler) };
}

/** Both pages up to the six digits; the approving page reads the new page's code by camera. */
export async function untilCodes({ page, url }, { decoder, handover = false, signin = null, ...rules }) {
  legs += 1;
  const context = page.context();
  const box = await dropBox(context, rules);
  const approver = await context.newPage();
  approver.setDefaultNavigationTimeout(90_000);
  await approver.addInitScript(fakeCamera);
  await page.goto(`${url('device-pairing-new')}&seed=leg-${legs}-${Date.now()}${handover ? '&primary=1' : ''}`);
  await page.getByTestId('pairing-show-code').click();
  const qr = page.getByTestId('pairing-qr');
  await qr.waitFor({ state: 'visible' });
  // A canvas is 300px wide before anything is drawn on it, so its width proved nothing and a blank
  // code could be photographed. The code is drawn in one task, white ground first: an opaque
  // first pixel is that task having run.
  await page.waitForFunction(() => document.querySelector('[data-testid="pairing-qr"]')?.getContext('2d')?.getImageData(0, 0, 1, 1).data[3] === 255);
  const image = await qr.evaluate((c) => c.toDataURL('image/png'));
  await approver.goto(`${url(handover ? 'device-pairing-handover' : 'device-pairing-approve')}&decoder=${decoder}${signin ? `&signin=${signin}` : ''}`);
  const camera = approver.getByTestId('pairing-camera');
  await approver.waitForFunction(() => ['native', 'wasm'].includes(document.querySelector('[data-testid="pairing-camera"]')?.dataset.decoder), undefined, { timeout: 30_000 });
  const reader = await camera.getAttribute('data-decoder');
  await approver.evaluate((d) => window.__feedQr(d), image);
  const codes = await Promise.all([page, approver].map(async (p) => {
    const code = p.getByTestId('pairing-short-code');
    await code.waitFor({ state: 'visible', timeout: 30_000 });
    return (await code.textContent()).replace(/\s/g, '');
  }));
  return { box, approver, codes, reader };
}

async function twoPagesPairOverACameraCode(leg) {
  for (const decoder of ['native', 'wasm']) {
    const { box, approver, codes, reader } = await untilCodes(leg, { tamperHello: false, decoder });
    try {
      if (decoder === 'wasm') assert.equal(reader, 'wasm', 'the bundled decoder was asked for');
      assert.match(codes[0], /^\d{6}$/);
      assert.equal(codes[0], codes[1], 'both screens show the same six digits');
      await settled(approver);
      await accessible(approver, `approver comparing (${reader})`);
      await touchSized(approver, leg.viewport, 'approver comparing');
      await accessible(leg.page, 'new device comparing');
      await touchSized(leg.page, leg.viewport, 'new device comparing');
      await approver.getByTestId('pairing-codes-match').click();
      await approver.getByTestId('pairing-approved').waitFor({ state: 'visible' });
      await leg.page.getByTestId('pairing-codes-match').click();
      await leg.page.getByTestId('harness-joined').waitFor({ state: 'visible', timeout: 30_000 });
      assert.deepEqual(box.writes, ['offer', 'hello', 'grant']);
    } finally {
      await approver.close();
      await box.close();
    }
  }
}

/** Negative control: a hello changed in transit gives different digits; "Doesn't match" seals nothing. */
async function aChangedHelloEndsWithNoGrant(leg) {
  const { box, approver, codes } = await untilCodes(leg, { tamperHello: true, decoder: 'native' });
  try {
    assert.notEqual(codes[0], codes[1], 'a changed hello must show different digits');
    await approver.getByTestId('pairing-codes-differ').click();
    await approver.locator('[data-testid="pairing-stopped"][data-stop="codes-differ"]').waitFor({ state: 'visible' });
    await leg.page.getByTestId('pairing-codes-differ').click();
    await leg.page.locator('[data-testid="pairing-stopped"][data-stop="codes-differ"]').waitFor({ state: 'visible' });
    for (const [p, where] of [[approver, 'approver stopped'], [leg.page, 'new device stopped']]) {
      await settled(p);
      await touchSized(p, leg.viewport, where);
      await accessible(p, where);
    }
    assert.deepEqual(box.writes, ['offer', 'hello'], 'nothing was sealed');
  } finally {
    await approver.close();
    await box.close();
  }
}

/** Both pages say "match" on a handover; the approving page now waits on the new device, never a tap. */
async function bothSayMatch(leg, approver) {
  await approver.getByTestId('pairing-codes-match').click();
  await approver.getByTestId('pairing-awaiting-proof').waitFor({ state: 'visible' });
  assert.equal(await approver.getByRole('button', { name: /signed in/i }).count(), 0, 'no button finishes a handover');
  await leg.page.getByTestId('pairing-codes-match').click();
}

/** The new primary's proof reaches the old one through the drop box, and only then is it handed over. */
async function aHandoverEndsOnTheNewPrimarysProof(leg) {
  const { box, approver } = await untilCodes(leg, { decoder: 'native', handover: true });
  try {
    await bothSayMatch(leg, approver);
    await leg.page.getByTestId('harness-joined').waitFor({ state: 'visible', timeout: 30_000 });
    await approver.getByTestId('pairing-handed-over').waitFor({ state: 'visible', timeout: 30_000 });
    assert.deepEqual(box.writes, ['offer', 'hello', 'grant', 'done']);
    await settled(approver);
    await touchSized(approver, leg.viewport, 'approver handed over');
    await accessible(approver, 'approver handed over');
  } finally {
    await approver.close();
    await box.close();
  }
}

/** Negative controls: a proof changed in transit is refused, and no proof at all is never a handover. */
async function noGoodProofKeepsTheRoot(leg) {
  const changed = await untilCodes(leg, { decoder: 'native', handover: true, tamperDone: true });
  try {
    await bothSayMatch(leg, changed.approver);
    await changed.approver.locator('[data-testid="pairing-handover-kept"][data-stop="proof-refused"]').waitFor({ state: 'visible', timeout: 30_000 });
    assert.equal(await changed.approver.getByTestId('pairing-handed-over').count(), 0);
    await settled(changed.approver);
    await touchSized(changed.approver, leg.viewport, 'approver kept the root');
    await accessible(changed.approver, 'approver kept the root');
  } finally {
    await changed.approver.close();
    await changed.box.close();
  }
  const none = await untilCodes(leg, { decoder: 'native', handover: true, refuseDone: true });
  try {
    await bothSayMatch(leg, none.approver);
    await leg.page.getByTestId('harness-joined').waitFor({ state: 'visible', timeout: 30_000 });
    const looked = none.box.doneLooks.count;
    for (let i = 0; i < 100 && none.box.doneLooks.count < looked + 3; i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.ok(none.box.doneLooks.count >= looked + 3, 'the approving page kept looking for a proof');
    assert.equal(await none.approver.getByTestId('pairing-awaiting-proof').count(), 1, 'still waiting, root kept');
    assert.equal(await none.approver.getByTestId('pairing-handed-over').count(), 0);
  } finally {
    await none.approver.close();
    await none.box.close();
  }
}

/** The devices list, the last-device warning and the handover warning fit, read and are touch-sized. */
async function theDeviceScreensFit({ page, url, viewport }) {
  for (const [scenario, testid] of [['device-pairing-devices', 'account-device'], ['device-pairing-last-device', 'last-device-warning'], ['device-pairing-handover', 'last-device-warning']]) {
    await page.goto(url(scenario));
    await page.getByTestId(testid).first().waitFor({ state: 'visible' });
    await settled(page);
    await touchSized(page, viewport, scenario);
    await accessible(page, scenario);
  }
}

export const DEVICE_PAIRING_CHECKS = {
  twoPagesPairOverACameraCode, aChangedHelloEndsWithNoGrant, aHandoverEndsOnTheNewPrimarysProof, noGoodProofKeepsTheRoot, theDeviceScreensFit,
};

/**
 * Pictures in a document, in real browsers, on the docs harness's `?collab=` relay inside the
 * chat's real drop target (`?beside=chat`, as ChatPane docks a document), at 1280 and 390 px:
 *
 * - a picture file dragged over the pages shows a placeholder where it would land, and the chat's
 *   overlay stays away; dropped, it is inserted there (the other person's page has it) and the
 *   chat stages nothing. Dropped on the conversation it is the chat's, as before (desktop);
 * - the line after a picture is below it: a click under the picture and ArrowDown from it put the
 *   caret below the picture's bottom;
 * - a hovering mouse outlines a picture; a click selects it, with four corner handles;
 * - a corner drag resizes it keeping its aspect, Shift frees the aspect, undo takes it back, and
 *   the other person's page has each size; Crop from the context menu shows edge handles, and an
 *   edge drag crops it (the other person's page too);
 * - dragging the picture shows it half-transparent where it would land, and drops it there.
 *
 * DOCS_IMAGES_SHOTS=<dir> saves a screenshot of each.
 */
import { join } from 'node:path';
import { serveDocsHarness } from './lib/docs-harness/serve.mjs';
import { ENGINES } from './lib/polish-harness/run-checks.mjs';

const VIEWPORTS = [{ name: 'desktop', width: 1280, height: 800 }, { name: 'phone', width: 390, height: 844 }];
const SHOTS = process.env.DOCS_IMAGES_SHOTS ?? null;

let failures = 0;
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
  if (!ok) failures += 1;
}

async function open(context, origin, room) {
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  page error: ${e.message}`));
  await page.goto(`${origin}/?collab=${room}&beside=chat`);
  await page.locator('canvas[data-layer="page"]').first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => window.docsHarnessCollab !== undefined);
  return page;
}

const images = (page) => page.evaluate(() => window.docsHarnessCollab.images());

/** Waits until `page`'s pictures satisfy `ok`; the last reading either way. */
async function imagesWhen(page, ok) {
  const deadline = Date.now() + 10_000;
  let last = [];
  while (Date.now() < deadline) {
    last = await images(page);
    if (ok(last)) return { met: true, images: last };
    await page.waitForTimeout(50);
  }
  return { met: false, images: last };
}

async function shot(page, name) {
  if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `docs-images-${name}.png`) });
}

/** A PNG of `w` x `h` drawn in the page, kept as `window.harnessFile`. */
const makePicture = (page, w, h) => page.evaluate(async ([width, height]) => {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d');
  g.fillStyle = '#2563eb';
  g.fillRect(0, 0, width, height);
  g.fillStyle = '#f59e0b';
  g.fillRect(width / 4, height / 4, width / 2, height / 2);
  window.harnessFile = new File([await canvas.convertToBlob({ type: 'image/png' })], 'harness-picture.png', { type: 'image/png' });
}, [w, h]);

/** Dispatches a file drag's events at a client point, as the browser does for a drag from the desktop. */
const drag = (page, x, y, types) => page.evaluate(([cx, cy, kinds]) => {
  const target = document.elementFromPoint(cx, cy);
  window.harnessDrag ??= new DataTransfer();
  if (window.harnessDrag.files.length === 0) window.harnessDrag.items.add(window.harnessFile);
  for (const type of kinds) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, dataTransfer: window.harnessDrag }));
  if (kinds.includes('drop')) window.harnessDrag = undefined;
}, [x, y, types]);

/** The caret's client box (the hidden textarea sits at it). */
const caret = (page) => page.getByTestId('editor-input').evaluate((el) => {
  const r = el.parentElement.getBoundingClientRect();
  return { x: r.left, top: r.top, bottom: r.bottom };
});
/** Presses `keys` in turn, then waits for the caret to stop moving; its client box then. */
async function pressAndSettle(page, keys) {
  for (const key of keys) await page.keyboard.press(key);
  let last = await caret(page);
  for (let still = 0; still < 3;) {
    await page.waitForTimeout(50);
    const now = await caret(page);
    still = now.x === last.x && now.top === last.top ? still + 1 : 0;
    last = now;
  }
  return last;
}
const frameBox = (page) => page.getByTestId('image-frame').first().boundingBox();
/** Waits until the selection outline is drawn at `shape`'s size, `perPt` px per Pt100: the handles follow the engine a render later. */
const outlineAt = (page, shape, perPt) => page.waitForFunction(([w, h]) => {
  const r = document.querySelector('[data-testid="image-selected"]')?.getBoundingClientRect();
  return r !== undefined && Math.abs(r.width - w) < 1 && Math.abs(r.height - h) < 1;
}, [shape.width * perPt, shape.height * perPt], { timeout: 10_000 }).then(() => true, () => false);
const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
/** The middle of what of `b` is inside the viewport: at 390px a picture runs past its right edge. */
const shownCenter = (b, viewport) => {
  const right = Math.min(b.x + b.width, viewport.width);
  const bottom = Math.min(b.y + b.height, viewport.height);
  return { x: (Math.max(b.x, 0) + right) / 2, y: (Math.max(b.y, 0) + bottom) / 2 };
};

async function pointerDrag(page, from, dx, dy, during) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  if (during !== undefined) await during();
  await page.mouse.up();
}

async function scenario(engineName, engine, viewport, origin) {
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const label = `${engineName}, ${viewport.width}px`;
  const tag = `${engineName}-${viewport.width}`;
  try {
    const room = `images-${engineName}-${viewport.name}-${Date.now()}`;
    const a = await open(context, origin, room);
    const b = await open(context, origin, room);
    await a.evaluate(() => window.docsHarnessCollab.insert('Before the picture\n\nAfter the picture'));
    await a.getByTestId('editor-input').focus();
    const empty = await pressAndSettle(a, ['ControlOrMeta+Home', 'ArrowDown']);
    const pageBox = await a.locator('canvas[data-layer="page"]').first().boundingBox();
    const at = { x: Math.max(empty.x + 4, pageBox.x + 8), y: (empty.top + empty.bottom) / 2 };

    // 1 and 5: a desktop picture dragged over the document is the document's.
    await makePicture(a, 480, 320);
    await drag(a, at.x, at.y, ['dragenter', 'dragover']);
    const placeholder = a.getByTestId('picture-preview-box');
    check(await placeholder.waitFor({ timeout: 5000 }).then(() => true, () => false) && await placeholder.getAttribute('data-kind') === 'placeholder',
      `${label}: a picture dragged over the page shows a placeholder where it would land`);
    check(!(await a.getByTestId('chat-drop-overlay').isVisible()), `${label}: the chat's drop overlay stays away from the document`);
    await shot(a, `${tag}-drop-preview`);
    await drag(a, at.x, at.y, ['drop']);
    const dropped = await imagesWhen(a, (list) => list.length === 1);
    check(dropped.met, `${label}: the dropped picture is in the document (${dropped.images.length})`);
    check((await imagesWhen(b, (list) => list.length === 1)).met, `${label}: the other person's page has it`);
    check((await a.getByTestId('harness-chat-staged').textContent()) === '', `${label}: the chat staged nothing`);
    await a.getByTestId('picture-preview').waitFor({ state: 'detached', timeout: 5000 });
    await shot(a, `${tag}-dropped`);
    if (viewport.name === 'desktop') {
      const chat = center(await a.getByTestId('harness-chat').boundingBox());
      await drag(a, chat.x, chat.y, ['dragenter', 'dragover']);
      check(await a.getByTestId('chat-drop-overlay').isVisible(), `${label}: over the conversation the chat's overlay shows`);
      await drag(a, chat.x, chat.y, ['drop']);
      check((await a.getByTestId('harness-chat-staged').textContent()) === 'harness-picture.png', `${label}: dropped on the conversation, the chat stages it`);
      check((await images(a)).length === 1, `${label}: and the document is unchanged`);
    }

    // 3: the line after the picture is below it.
    await a.getByTestId('image-frame').first().waitFor({ timeout: 10_000 });
    let frame = await frameBox(a);
    // On the next line's text, not in the gap just under the picture (the picture's own line's descent).
    await a.mouse.click(frame.x + 4, frame.y + frame.height + 22);
    let below = await pressAndSettle(a, []);
    check(below.top >= frame.y + frame.height - 1, `${label}: a click under the picture puts the caret below it (caret ${below.top.toFixed(0)}, picture bottom ${(frame.y + frame.height).toFixed(0)})`);
    below = await pressAndSettle(a, ['ArrowUp', 'ArrowDown']);
    check(below.top >= frame.y + frame.height - 1, `${label}: ArrowDown from the picture's line reaches the line below it`);
    await a.keyboard.type('typed ');
    check((await pressAndSettle(a, [])).top >= frame.y + frame.height - 1, `${label}: what is typed there is set below the picture`);

    // 4: hover outline, then selection with its corner handles.
    const frameEl = a.getByTestId('image-frame').first();
    await a.mouse.move(shownCenter(frame, viewport).x, shownCenter(frame, viewport).y);
    const outline = await frameEl.evaluate((el) => getComputedStyle(el).outlineStyle);
    check(outline === 'solid', `${label}: a hovering mouse outlines the picture (${outline})`);
    await shot(a, `${tag}-hover`);
    await a.mouse.click(shownCenter(frame, viewport).x, shownCenter(frame, viewport).y);
    check((await imagesWhen(a, (list) => list[0]?.selected === true)).met, `${label}: a click selects the picture`);
    const corners = await a.waitForFunction(() => document.querySelectorAll('[data-testid^="image-corner-"]').length === 4, null, { timeout: 5000 }).then(() => true, () => false);
    check(corners, `${label}: a selected picture has four corner handles`);
    await shot(a, `${tag}-selected`);

    // 2: resize by a corner, Shift for a free aspect, undo. The bottom-left corner: at 390px the right ones are past the viewport.
    const [start] = await images(a);
    const perPt = (await a.getByTestId('image-selected').boundingBox()).width / start.width;
    const corner = center(await a.getByTestId('image-corner-bottom-left').boundingBox());
    await pointerDrag(a, corner, -50, 5, () => shot(a, `${tag}-resizing`));
    const grown = await imagesWhen(a, (list) => list[0]?.width > start.width);
    const kept = grown.met && Math.abs(grown.images[0].width / grown.images[0].height - start.width / start.height) < 0.02;
    check(kept, `${label}: a corner drag resizes it keeping its aspect (${start.width}x${start.height} -> ${grown.images[0]?.width}x${grown.images[0]?.height})`);
    check((await imagesWhen(b, (list) => list[0]?.width === grown.images[0]?.width)).met, `${label}: the other person's page has the new size`);
    const drawn = await outlineAt(a, grown.images[0], perPt);
    await a.keyboard.down('Shift');
    await pointerDrag(a, center(await a.getByTestId('image-corner-bottom-left').boundingBox()), -30, 0);
    await a.keyboard.up('Shift');
    const free = await imagesWhen(a, (list) => list[0]?.width > grown.images[0].width);
    check(drawn && free.met && free.images[0].height === grown.images[0].height, `${label}: with Shift only the dragged side changes`);
    await a.getByTestId('editor-input').focus();
    await a.keyboard.press('ControlOrMeta+z');
    check((await imagesWhen(a, (list) => list[0]?.width === grown.images[0].width)).met, `${label}: undo takes the last resize back`);

    // 2: Crop from the context menu, an edge dragged.
    frame = await frameBox(a);
    await a.mouse.click(shownCenter(frame, viewport).x, shownCenter(frame, viewport).y, { button: 'right' });
    await a.getByTestId('docs-menu-image-crop').click();
    const left = a.getByTestId('image-crop-left');
    check(await left.waitFor({ timeout: 5000 }).then(() => true, () => false), `${label}: Crop shows the picture's edge handles`);
    await shot(a, `${tag}-crop-mode`);
    const before = (await images(a))[0];
    await pointerDrag(a, center(await left.boundingBox()), 30, 0);
    const cropped = await imagesWhen(a, (list) => (list[0]?.crop?.left ?? 0) > 0);
    check(cropped.met && cropped.images[0].width < before.width && cropped.images[0].height === before.height, `${label}: dragging the left edge crops it at its scale`);
    check((await imagesWhen(b, (list) => (list[0]?.crop?.left ?? 0) === cropped.images[0]?.crop?.left)).met, `${label}: the other person's page has the crop`);
    await shot(a, `${tag}-cropped`);
    await a.getByTestId('image-crop-done').click();
    await left.waitFor({ state: 'detached', timeout: 5000 });

    // 5: drag the picture to the end of the first line, previewed where it lands.
    await a.getByTestId('editor-input').focus();
    const end = await pressAndSettle(a, ['ControlOrMeta+Home', 'End']);
    frame = await frameBox(a);
    const from = shownCenter(frame, viewport);
    let previewKind = null;
    await pointerDrag(a, from, end.x + 6 - from.x, (end.top + end.bottom) / 2 - from.y, async () => {
      const box = a.getByTestId('picture-preview-box');
      await box.waitFor({ timeout: 5000 }).catch(() => undefined);
      previewKind = await box.getAttribute('data-kind').catch(() => null);
      await shot(a, `${tag}-move-preview`);
    });
    check(previewKind === 'picture', `${label}: a dragged picture is previewed, itself, where it would land (${previewKind})`);
    const moved = await imagesWhen(a, (list) => list[0] !== undefined && list[0].y < cropped.images[0].y);
    check(moved.met, `${label}: dropped, it moves to the first line`);
    check((await imagesWhen(b, (list) => list[0]?.y === moved.images[0]?.y)).met, `${label}: the other person's page has it moved`);
    await shot(a, `${tag}-moved`);
  } finally {
    await context.close();
    await browser.close();
  }
}

const harness = await serveDocsHarness();
try {
  for (const [name, engine] of Object.entries(ENGINES)) {
    for (const viewport of VIEWPORTS) {
      console.log(`\n${name}, ${viewport.name}`);
      await scenario(name, engine, viewport, harness.origin);
    }
  }
} finally {
  await harness.close();
}
console.log(failures === 0 ? '\nPictures in a document hold.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);

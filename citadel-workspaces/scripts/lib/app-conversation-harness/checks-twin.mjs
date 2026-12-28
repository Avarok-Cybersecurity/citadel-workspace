/** The same words in the workspace's chat (`?as=chat`) and in an app's conversation: the same pixels. */

/**
 * Two pictures of one thing differ by 1 or 2 of 255 where the browser's tiles met differently, and
 * at the edge of a letter or two by a little more. Another weight, colour or size moves hundreds.
 */
const ROUNDING = 3;
const EDGE_PIXELS = 24;

/** How many pixels differ by more than rounding, or null when the sizes do. */
function pixelsApart(page, a, b) {
  return page.evaluate(async ([one, two, rounding]) => {
    const pixels = async (base64) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
    };
    const [x, y] = [await pixels(one), await pixels(two)];
    if (x.width !== y.width || x.height !== y.height) return null;
    let apart = 0;
    for (let i = 0; i < x.data.length; i += 4) if ([0, 1, 2].some((c) => Math.abs(x.data[i + c] - y.data[i + c]) > rounding)) apart++;
    return apart;
  }, [a.toString('base64'), b.toString('base64'), ROUNDING]);
}

/** A picture of one element once nothing on the page moves. */
async function picture(locator) {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
  const box = await locator.boundingBox();
  return { png: await locator.screenshot({ animations: 'disabled' }), size: `${box.width.toFixed(1)}x${box.height.toFixed(1)}` };
}

const PAIRS = [
  { what: 'a note', chat: (p) => p.locator('[data-testid="message-bubble"]').nth(1), app: (p) => p.locator('[data-testid="app-note-bubble"]').nth(1) },
  { what: 'your own note', chat: (p) => p.locator('[data-testid="message-bubble"]').nth(3), app: (p) => p.locator('[data-testid="app-note-bubble"]').nth(3) },
  { what: 'a day', chat: (p) => p.locator('[data-testid="day-label"]').first(), app: (p) => p.locator('[data-testid="day-label"]').first() },
  { what: 'Send', chat: (p) => p.locator('[data-testid="chat-send"]'), app: (p) => p.locator('[data-testid="chat-send"]') },
];

export async function isTheChats(page, open, label, check) {
  await open('as=chat');
  const chat = [];
  for (const pair of PAIRS) chat.push(await picture(pair.chat(page)));
  const chatBox = await page.locator('[data-composer-frame]').boundingBox();
  const chatInset = chatBox.y - (await page.locator('[data-composer]').boundingBox()).y;
  await open('state=talk');
  for (const [i, pair] of PAIRS.entries()) {
    const app = await picture(pair.app(page));
    const off = await pixelsApart(page, chat[i].png, app.png);
    check(off !== null && off <= EDGE_PIXELS, `${label}: ${pair.what} is the chat's, pixel for pixel (${app.size}, the chat's ${chat[i].size}, ${off} pixels apart)`);
  }
  // The chat's box stands this far from its composer's edge; "To:" stands as far from the box.
  const inset = await page.evaluate(() => {
    const words = document.createRange();
    words.selectNodeContents(document.querySelector('[data-testid="app-conversation-to"] bdi'));
    return document.querySelector('[data-composer-frame]').getBoundingClientRect().top - words.getBoundingClientRect().bottom;
  });
  check(Math.abs(inset - chatInset) <= 2, `${label}: "To:" is as far from the message box as the chat's edge (${inset}, the chat's ${chatInset})`);
  const appBox = await page.locator('[data-composer-frame]').boundingBox();
  check(appBox.height === chatBox.height, `${label}: the message box is the chat's height (${appBox.height}, the chat's ${chatBox.height})`);
}

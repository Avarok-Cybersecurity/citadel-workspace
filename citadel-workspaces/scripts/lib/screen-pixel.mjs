/** The colour at CSS (x, y) of the page, from a screenshot (so it is what was composited, worker canvas included). */
export async function pixel(page, x, y, dpr) {
  const shot = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'device' });
  return page.evaluate(async ({ b64, dpr: r }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(Math.floor(r / 2), Math.floor(r / 2), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, { b64: shot.toString('base64'), dpr });
}

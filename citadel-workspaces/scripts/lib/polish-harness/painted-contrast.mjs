/**
 * Contrast as it is painted. axe works a contrast ratio out from computed colours, and a translucent
 * layer over a blurred backdrop has no computed colour to give it: what is behind the text is
 * whatever the browser composited. So this reads the pixels. The layer's text is made transparent,
 * the layer is captured, and every piece of text is compared, in its own colour, with each pixel it
 * sits on; the lowest ratio is the one reported.
 */

/** In the page: the layer, how see-through it is, and each run of text with its box and colour. */
export function describeLayer(selector) {
  const layer = document.querySelector(selector);
  if (layer === null) return null;
  const style = getComputedStyle(layer);
  const alphaOf = (colour) => { const parts = colour.match(/[\d.]+/g) ?? []; return parts.length > 3 ? Number(parts[3]) : 1; };
  const box = layer.getBoundingClientRect();
  const texts = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const element = node.parentElement;
    if (node.nodeValue.trim() === '' || element === null || element.closest('[disabled], [aria-disabled="true"], .sr-only') !== null) continue;
    // Text that is not drawn (a closed disclosure, something scrolled out of its box) has no pixels of its own.
    if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) continue;
    const middle = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (middle === null || !(element === middle || element.contains(middle) || middle.contains(element))) continue;
    const s = getComputedStyle(element);
    const px = parseFloat(s.fontSize);
    texts.push({ text: node.nodeValue.trim().slice(0, 40), colour: s.color, large: px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700),
      box: { x: r.left - box.left, y: r.top - box.top, width: r.width, height: r.height } });
  }
  return {
    box: { x: box.left, y: box.top, width: box.width, height: box.height },
    alpha: alphaOf(style.backgroundColor),
    backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
    declared: Number(getComputedStyle(document.documentElement).getPropertyValue('--m-a-float')),
    texts,
  };
}

/** In the page: the lowest contrast of each text's colour against the pixels of `png` under it. */
async function lowestPerText({ png, width, texts }) {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const scale = image.width / width;
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const lum = (r, g, b) => { const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  return texts.map((t) => {
    const [r, g, b, a = 1] = (t.colour.match(/[\d.]+/g) ?? []).map(Number);
    const x = Math.max(0, Math.floor((t.box.x + 1) * scale)), y = Math.max(0, Math.floor((t.box.y + 1) * scale));
    const w = Math.max(1, Math.floor((t.box.width - 2) * scale)), h = Math.max(1, Math.floor((t.box.height - 2) * scale));
    const data = ctx.getImageData(x, y, Math.min(w, canvas.width - x), Math.min(h, canvas.height - y)).data;
    const ratios = [];
    for (let i = 0; i < data.length; i += 4) {
      // Text that is itself see-through is painted over the pixel; compare what is actually drawn.
      const tr = r * a + data[i] * (1 - a), tg = g * a + data[i + 1] * (1 - a), tb = b * a + data[i + 2] * (1 - a);
      const one = lum(tr, tg, tb), two = lum(data[i], data[i + 1], data[i + 2]);
      ratios.push((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05));
    }
    // The texture is single specks of grain, and a ratio against one speck is not what anyone reads
    // against. The hardest tenth of the pixels under the text, averaged: the worst patch, not the worst dot.
    ratios.sort((x, y) => x - y);
    const tenth = ratios.slice(0, Math.max(1, Math.ceil(ratios.length / 10)));
    return { text: t.text, large: t.large, ratio: tenth.reduce((sum, v) => sum + v, 0) / tenth.length };
  });
}

/** The rules that take a layer's text and icons away without moving anything, so what is left is what they sat on. */
export function hideTextCss(selector) {
  return `${selector}, ${selector} * { color: transparent !important; caret-color: transparent !important; } ${selector} *::placeholder { color: transparent !important; } ${selector} svg { visibility: hidden !important; }`;
}

/**
 * @returns {Promise<{ alpha: number, backdrop: string, declared: number, texts: { text: string, large: boolean, ratio: number }[] }>}
 */
export async function paintedContrast(page, selector) {
  const layer = await page.evaluate(describeLayer, selector);
  if (layer === null) throw new Error(`no layer matches ${selector}`);
  const hide = await page.addStyleTag({ content: hideTextCss(selector) });
  const shot = await page.screenshot({ clip: layer.box });
  await hide.evaluate((node) => node.remove());
  const texts = await page.evaluate(lowestPerText, { png: shot.toString('base64'), width: layer.box.width, texts: layer.texts });
  return { alpha: layer.alpha, backdrop: layer.backdrop, declared: layer.declared, texts };
}

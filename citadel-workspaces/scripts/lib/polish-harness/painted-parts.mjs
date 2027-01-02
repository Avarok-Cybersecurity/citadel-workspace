/**
 * Contrast of a layer's text and of its shapes (icons, lights, dots, outlines), as painted. Like
 * painted-contrast.mjs it reads pixels, and it goes further in two ways a bar of tokens needs:
 * a colour is resolved by painting it (a `color-mix(in oklab, ...)` computes to `oklab(...)`,
 * which no pattern over "rgb" reads), and a shape is compared with what it stands on, which is
 * the layer photographed with the shape taken away.
 *
 * What is under a text is where its glyphs are painted, not the box its font reserves for it:
 * the rows between the top and the foot of these very letters (a font with a tall line put the
 * outline of a desktop's number, which the number never touches, "under" the number), and only
 * the part no ancestor clips away (a name cut short with an ellipsis still measures its whole
 * length, which reached under the next window's icon). Both differ by font, so a run on another
 * system's fonts failed where nothing read badly.
 *
 * A shape is `{ name, selector, paint }`: `ink` is drawn in the element's `color` (an icon),
 * `fill` in its background, `ring` in its box shadow's colour (an outline drawn as a shadow).
 */

/** In the page: every run of text and every asked shape under `root`, each with its box and its colour as [r, g, b, a]. */
function describeParts({ root: rootSelector, shapes, skip }) {
  const root = document.querySelector(rootSelector);
  if (root === null) return null;
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (colour) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#000'; probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; return d[3] === 0 ? [0, 0, 0, 0] : [d[0], d[1], d[2], d[3] / 255]; };
  const frame = root.getBoundingClientRect();
  const within = (r) => ({ x: r.left - frame.left, y: r.top - frame.top, width: r.width, height: r.height });
  const drawn = (el) => el.closest('[disabled], [aria-disabled="true"], .sr-only') === null && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
  const inFrame = (r) => r.width >= 1 && r.height >= 1 && r.left >= frame.left - 0.5 && r.right <= frame.right + 0.5 && r.top >= frame.top - 0.5 && r.bottom <= frame.bottom + 0.5;
  /** The rows of `r` in which the glyphs of `text` are painted: from the top of its tallest letter to the foot of its lowest, on the baseline the font's own box gives. */
  const inked = (r, s, text) => {
    probe.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const m = probe.measureText(text);
    const reserved = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    if (!(reserved > 0) || r.height > reserved * 1.5) return r; // several lines, or a font that does not say: the whole box
    const baseline = r.top + (r.height - reserved) / 2 + m.fontBoundingBoxAscent;
    const top = Math.max(r.top, baseline - m.actualBoundingBoxAscent), bottom = Math.min(r.bottom, baseline + m.actualBoundingBoxDescent);
    return bottom - top >= 1 ? { left: r.left, right: r.right, top, bottom, width: r.width, height: bottom - top } : r;
  };
  /** The part of `r` no ancestor up to the root clips away. */
  const unclipped = (r, element) => {
    let { left, right, top, bottom } = r;
    for (let el = element; el !== null && el !== root.parentElement; el = el.parentElement) {
      const s = getComputedStyle(el);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const c = el.getBoundingClientRect();
      left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom);
    }
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  };
  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const element = node.parentElement;
    if (node.nodeValue.trim() === '' || element === null || !drawn(element) || element.closest(skip) !== null) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const whole = range.getBoundingClientRect();
    if (whole.width < 2 || whole.height < 2 || !inFrame(whole)) continue;
    const s = getComputedStyle(element);
    const r = unclipped(inked(whole, s, node.nodeValue.trim()), element);
    if (r.width < 1 || r.height < 1) continue;
    const px = parseFloat(s.fontSize);
    texts.push({ name: node.nodeValue.trim().slice(0, 40), colour: rgba(s.color), large: px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700), box: within(r) });
  }
  const found = [];
  for (const { name, selector, paint } of shapes) {
    for (const el of root.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      if (!drawn(el) || !inFrame(r)) continue;
      const s = getComputedStyle(el);
      // A shadow's computed value is its colour and then its lengths; the colour is what is before the first length.
      const colour = paint === 'ink' ? s.color : paint === 'fill' ? s.backgroundColor : s.boxShadow.replace(/\s-?[\d.]+px.*$/, '');
      // A fill that paints nothing is no shape: what stands in it is then read as the text and the icons it is (a call on a bar that gives it no pill).
      if (paint === 'fill' && rgba(colour)[3] === 0) continue;
      found.push({ name: `${name} (${el.closest('[data-testid]')?.dataset.testid ?? el.className})`, paint, colour: rgba(colour), box: within(r) });
    }
  }
  return { box: { x: frame.left, y: frame.top, width: frame.width, height: frame.height }, texts, shapes: found };
}

/** In the page: for each part, its colour against the hardest tenth of the pixels of `png` under its box. */
async function ratiosOf({ png, width, parts }) {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const scale = image.width / width;
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const lum = (r, g, b) => { const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  return parts.map((part) => {
    const [r, g, b, a] = part.colour;
    const x = Math.max(0, Math.floor(part.box.x * scale)), y = Math.max(0, Math.floor(part.box.y * scale));
    const w = Math.max(1, Math.floor(part.box.width * scale)), h = Math.max(1, Math.floor(part.box.height * scale));
    const data = ctx.getImageData(x, y, Math.max(1, Math.min(w, canvas.width - x)), Math.max(1, Math.min(h, canvas.height - y))).data;
    const ratios = [];
    for (let i = 0; i < data.length; i += 4) {
      const one = lum(r * a + data[i] * (1 - a), g * a + data[i + 1] * (1 - a), b * a + data[i + 2] * (1 - a)), two = lum(data[i], data[i + 1], data[i + 2]);
      ratios.push((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05));
    }
    ratios.sort((p, q) => p - q);
    const tenth = ratios.slice(0, Math.max(1, Math.ceil(ratios.length / 10)));
    return { name: part.name, paint: part.paint ?? 'text', large: part.large === true, ratio: tenth.reduce((sum, v) => sum + v, 0) / tenth.length };
  });
}

const HIDE = { fill: 'background: transparent !important;', ring: 'box-shadow: none !important;', ink: 'visibility: hidden !important;' };

/**
 * `skip`: text under these is not the layer's own (an app's picture), and is not judged.
 * @param {import('playwright').Page} page @param {string} root @param {{ name: string, selector: string, paint: 'ink' | 'fill' | 'ring' }[]} shapes @param {string} skip
 * @returns {Promise<{ texts: { name: string, large: boolean, ratio: number }[], shapes: { name: string, paint: string, ratio: number }[] }>}
 */
export async function paintedParts(page, root, shapes, skip) {
  const parts = await page.evaluate(describeParts, { root, shapes, skip });
  if (parts === null) throw new Error(`no layer matches ${root}`);
  // Two pictures: the layer without its text and icons (what they stand on, fills included), then without the fills and rings too.
  const noInk = `${root}, ${root} * { color: transparent !important; caret-color: transparent !important; } ${root} *::placeholder { color: transparent !important; } ${root} svg { visibility: hidden !important; } ${shapes.filter((s) => s.paint === 'ink').map((s) => `${root} ${s.selector} { ${HIDE.ink} }`).join(' ')}`;
  const noShapes = shapes.filter((s) => s.paint !== 'ink').map((s) => `${root} ${s.selector} { ${HIDE[s.paint]} }`).join(' ');
  const first = await page.addStyleTag({ content: noInk });
  const under = (await page.screenshot({ clip: parts.box })).toString('base64');
  const second = await page.addStyleTag({ content: noShapes });
  const bare = (await page.screenshot({ clip: parts.box })).toString('base64');
  await first.evaluate((node) => node.remove());
  await second.evaluate((node) => node.remove());
  const inked = parts.shapes.filter((s) => s.paint === 'ink'), filled = parts.shapes.filter((s) => s.paint !== 'ink');
  return {
    texts: await page.evaluate(ratiosOf, { png: under, width: parts.box.width, parts: parts.texts }),
    shapes: [...await page.evaluate(ratiosOf, { png: under, width: parts.box.width, parts: inked }), ...await page.evaluate(ratiosOf, { png: bare, width: parts.box.width, parts: filled })],
  };
}

/**
 * A small GIF89a encoder for flat-colour art: one global palette of up to 255 colours taken by
 * popularity over every frame (index 255 is transparent), each frame after the first cropped to
 * what changed and the unchanged pixels left transparent, so a still background costs nothing,
 * then LZW-coded. No dependencies, so the picture is rebuilt from source with what the repo has.
 */

const TRANSPARENT = 255;
const key15 = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

/** Up to 255 colours: the most used 15-bit bins, each at the mean of the pixels that fell in it. */
export function buildPalette(frames) {
  const count = new Float64Array(32768);
  const sum = new Float64Array(32768 * 3);
  for (const rgba of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      const k = key15(rgba[i], rgba[i + 1], rgba[i + 2]);
      count[k] += 1; sum[k * 3] += rgba[i]; sum[k * 3 + 1] += rgba[i + 1]; sum[k * 3 + 2] += rgba[i + 2];
    }
  }
  const used = [];
  for (let k = 0; k < 32768; k += 1) if (count[k] > 0) used.push(k);
  used.sort((a, b) => count[b] - count[a] || a - b);
  return used.slice(0, TRANSPARENT).map((k) => [0, 1, 2].map((c) => Math.round(sum[k * 3 + c] / count[k])));
}

/** Every pixel as its nearest palette index, a 15-bit bin at a time. */
export function indexFrame(rgba, palette) {
  const cache = new Int16Array(32768).fill(-1);
  const out = new Uint8Array(rgba.length / 4);
  for (let p = 0, i = 0; i < rgba.length; i += 4, p += 1) {
    const k = key15(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (cache[k] < 0) {
      let best = 0; let bestD = Infinity;
      for (let j = 0; j < palette.length; j += 1) {
        const [r, g, b] = palette[j];
        const d = (r - rgba[i]) ** 2 + (g - rgba[i + 1]) ** 2 + (b - rgba[i + 2]) ** 2;
        if (d < bestD) { bestD = d; best = j; }
      }
      cache[k] = best;
    }
    out[p] = cache[k];
  }
  return out;
}

/** GIF's variable-width LZW, as omggif writes it: a clear code first, and again whenever the table fills. */
export function lzw(indices, minCodeSize = 8) {
  const clear = 1 << minCodeSize; const eoi = clear + 1;
  let size = minCodeSize + 1; let next = eoi + 1; let table = new Map();
  const out = []; let cur = 0; let bits = 0;
  const emit = (code) => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    const k = indices[i]; const key = (prefix << 8) | k; const found = table.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); next = eoi + 1; size = minCodeSize + 1; table = new Map(); }
    else { if (next >= (1 << size)) size += 1; table.set(key, next); next += 1; }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}

const u16 = (n) => [n & 255, (n >> 8) & 255];
const subBlocks = (bytes) => {
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) { const chunk = bytes.slice(i, i + 255); out.push(chunk.length); for (const b of chunk) out.push(b); }
  out.push(0);
  return out;
};

/** The smallest box holding every pixel that differs from the frame before; null when none does. */
function changedBox(prev, cur, width, height) {
  let x0 = width; let y0 = height; let x1 = -1; let y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (prev[p] !== cur[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * `frames`: RGBA byte arrays of `width` x `height`; `delayCs`: hundredths of a second each.
 * `loop`: repeat for ever (an animation) or not (a still). Returns the file's bytes.
 */
export function encodeGif({ width, height, frames, delayCs, loop }) {
  const palette = buildPalette(frames);
  const bytes = [...Buffer.from('GIF89a'), ...u16(width), ...u16(height), 0xf7, 0, 0];
  for (let j = 0; j < 256; j += 1) bytes.push(...(palette[j] ?? [0, 0, 0]));
  if (loop) bytes.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0, 0, 0);
  const put = (more) => { for (const b of more) bytes.push(b); };
  let prev = null;
  const indexed = frames.map((f) => indexFrame(f, palette));
  indexed.forEach((cur) => {
    let box = prev === null ? { x: 0, y: 0, w: width, h: height } : changedBox(prev, cur, width, height);
    // An unchanged frame is one transparent pixel, so the timing stays exact.
    if (box === null) box = { x: 0, y: 0, w: 1, h: 1 };
    const pixels = new Uint8Array(box.w * box.h);
    for (let y = 0; y < box.h; y += 1) for (let x = 0; x < box.w; x += 1) {
      const p = (box.y + y) * width + box.x + x;
      pixels[y * box.w + x] = prev !== null && prev[p] === cur[p] ? TRANSPARENT : cur[p];
    }
    put([0x21, 0xf9, 0x04, (1 << 2) | 1, ...u16(delayCs), TRANSPARENT, 0]);
    put([0x2c, ...u16(box.x), ...u16(box.y), ...u16(box.w), ...u16(box.h), 0, 8]);
    put(subBlocks(lzw(pixels)));
    prev = cur;
  });
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

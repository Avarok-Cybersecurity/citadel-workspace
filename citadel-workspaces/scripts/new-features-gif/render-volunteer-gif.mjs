/**
 * Renders the volunteer invitation's picture (volunteer-scene.js) and writes it as two GIFs in
 * public/new-features: the animation, and its first frame alone for reduced motion and pause.
 *
 *   node scripts/new-features-gif/render-volunteer-gif.mjs           # writes both
 *   node scripts/new-features-gif/render-volunteer-gif.mjs --check   # fails if the committed files differ
 *
 * Frames are drawn by Chromium's canvas with the repo's own Inter, so no system font is involved,
 * and encoded by gif-encode.mjs. Before anything is written, each file is decoded by the browser's
 * own GIF decoder (WebCodecs ImageDecoder) and every frame compared with what was drawn: an
 * encoder fault cannot ship as a picture that only looks right in one viewer.
 */
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPalette, encodeGif, indexFrame } from './gif-encode.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const OUT = join(root, 'public', 'new-features');
const WIDTH = 560; const HEIGHT = 300;
const FRAMES = 80; const DELAY_CS = 8;
/** Per channel, after the palette: anti-aliased edges land on a neighbouring colour, nothing more. */
const MAX_MEAN_ERROR = 3;

const check = process.argv.includes('--check');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  // A secure origin, which WebCodecs' ImageDecoder needs; nothing leaves the machine.
  await page.route('https://render.invalid/', (route) => route.fulfill({ contentType: 'text/html', body: `<canvas id="c" width="${WIDTH}" height="${HEIGHT}"></canvas>` }));
  await page.goto('https://render.invalid/');
  const font = readFileSync(join(root, 'public', 'fonts', 'celestial', 'Inter-Bold.woff2')).toString('base64');
  await page.evaluate(async (b64) => {
    const face = new FontFace('Inter', Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)), { weight: '600' });
    document.fonts.add(await face.load());
  }, font);
  await page.addScriptTag({ content: readFileSync(join(here, 'volunteer-scene.js'), 'utf8') });

  const frames = [];
  for (let i = 0; i < FRAMES; i += 1) {
    const b64 = await page.evaluate((t) => {
      const ctx = document.getElementById('c').getContext('2d', { willReadFrequently: true });
      window.drawVolunteerScene(ctx, t);
      const data = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
      let s = '';
      for (let j = 0; j < data.length; j += 0x8000) s += String.fromCharCode(...data.subarray(j, j + 0x8000));
      return btoa(s);
    }, i / FRAMES);
    frames.push(new Uint8Array(Buffer.from(b64, 'base64')));
  }

  const files = {
    'volunteer-network.gif': { frames, bytes: encodeGif({ width: WIDTH, height: HEIGHT, frames, delayCs: DELAY_CS, loop: true }) },
    'volunteer-network-still.gif': { frames: [frames[0]], bytes: encodeGif({ width: WIDTH, height: HEIGHT, frames: [frames[0]], delayCs: 0, loop: false }) },
  };

  for (const [name, { frames: drawn, bytes }] of Object.entries(files)) {
    const decoded = await page.evaluate(async (b64) => {
      const decoder = new ImageDecoder({ data: Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)), type: 'image/gif' });
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      const canvas = new OffscreenCanvas(560, 300); const ctx = canvas.getContext('2d');
      const out = [];
      for (let i = 0; i < count; i += 1) {
        const { image } = await decoder.decode({ frameIndex: i });
        ctx.clearRect(0, 0, 560, 300); ctx.drawImage(image, 0, 0); image.close();
        const data = ctx.getImageData(0, 0, 560, 300).data;
        let s = '';
        for (let j = 0; j < data.length; j += 0x8000) s += String.fromCharCode(...data.subarray(j, j + 0x8000));
        out.push(btoa(s));
      }
      return out;
    }, Buffer.from(bytes).toString('base64'));
    if (decoded.length !== drawn.length) throw new Error(`${name}: decoded ${decoded.length} frames of ${drawn.length}`);
    const palette = buildPalette(drawn);
    decoded.forEach((b64, i) => {
      const got = Buffer.from(b64, 'base64');
      const want = indexFrame(drawn[i], palette);
      let error = 0;
      for (let p = 0; p < want.length; p += 1) for (let c = 0; c < 3; c += 1) error += Math.abs(got[p * 4 + c] - palette[want[p]][c]);
      const mean = error / (want.length * 3);
      if (mean > 0.01) throw new Error(`${name}: frame ${i} decodes ${mean.toFixed(3)} per channel away from what was encoded`);
      let drift = 0;
      for (let p = 0; p < drawn[i].length; p += 4) for (let c = 0; c < 3; c += 1) drift += Math.abs(drawn[i][p + c] - got[p + c]);
      if (drift / (want.length * 3) > MAX_MEAN_ERROR) throw new Error(`${name}: frame ${i} is ${(drift / (want.length * 3)).toFixed(2)} per channel from the drawing`);
    });
    const path = join(OUT, name);
    if (check) {
      const committed = readFileSync(path);
      if (!committed.equals(Buffer.from(bytes))) throw new Error(`${name} differs from what the source renders; run this script without --check and commit it`);
      console.log(`${name}: matches the source (${bytes.length} bytes, ${drawn.length} frames)`);
    } else {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(path, bytes);
      console.log(`${name}: ${bytes.length} bytes, ${drawn.length} frames, decoded and compared`);
    }
  }
} finally {
  await browser.close();
}

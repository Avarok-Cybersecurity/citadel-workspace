/** Diagnostic, helper branch only: why text at 390 px differs between a list that scrolls and one that does not. */
import { chromium } from 'playwright'; import { mkdirSync, writeFileSync } from 'node:fs'; import { resolve } from 'node:path';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import { isTheChats as now } from './lib/app-conversation-harness/checks-twin.mjs';
import { isTheChats as before } from './zz-old.mjs';
const out = resolve('text-smoothing'); mkdirSync(out, { recursive: true });
const h = await serveHarness(resolve('scripts/lib/app-conversation-harness')); const b = await chromium.launch();
const coloured = (p, png) => p.evaluate(async (b64) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))])); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (Math.max(d[k], d[k + 1], d[k + 2]) - Math.min(d[k], d[k + 1], d[k + 2]) > 60) n++; return n; }, png.toString('base64'));
for (const [w, height, s, m] of [[1440, 900, 1, false], [768, 1024, 2, false], [390, 844, 2, true]]) {
  const c = await b.newContext({ viewport: { width: w, height }, deviceScaleFactor: s, hasTouch: m, isMobile: m, reducedMotion: 'reduce' }); const p = await c.newPage();
  const open = async (q) => { await p.goto(`${h.origin}/?theme=light&${q}`); await p.locator('[data-composer-frame]').waitFor(); await p.evaluate(() => document.fonts.ready); };
  for (const [name, compare] of [['before', before], ['now', now]]) await compare(p, open, `${name} ${w}`, (ok, t) => { if (/pixel for|both scroll/.test(t)) console.log(ok ? 'ok  ' : 'DIFF', t); });
  for (const tall of [height, 480]) for (const [q, sel] of [['as=chat', 'message-bubble'], ['state=talk', 'app-note-bubble']]) {
    await p.setViewportSize({ width: w, height: tall }); await open(q); await p.waitForTimeout(400);
    const one = p.locator(`[data-testid="${sel}"]`).nth(1); await one.scrollIntoViewIfNeeded();
    const scrolls = await one.evaluate((el) => { for (let at = el.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at.scrollHeight > at.clientHeight; return null; });
    const png = await one.screenshot(); writeFileSync(resolve(out, `${w}-${tall}-${q.split('=')[1]}.png`), png);
    console.log(`${w}x${tall} ${q}: scrolls ${scrolls}, y ${(await one.boundingBox()).y}, coloured pixels ${await coloured(p, png)}`);
  }
  await c.close();
}
await b.close(); await h.close();

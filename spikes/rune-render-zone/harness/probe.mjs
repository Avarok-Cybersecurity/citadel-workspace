// SPIKE probe: node probe.mjs <chromium|webkit> <390|desktop> <gpu|cpu> <outDir>
// PLAYWRIGHT_DIR points at a node_modules holding playwright and @axe-core/playwright.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ime } from './probe-input.mjs';

const [engine, vp, gpu, out] = process.argv.slice(2);
const req = createRequire(join(process.env.PLAYWRIGHT_DIR, 'x.js'));
const pw = req('playwright');
const { default: AxeBuilder } = await import(req.resolve('@axe-core/playwright'));
const URL_ = process.env.HARNESS_URL;
const viewport = vp === '390' ? { width: 390, height: 844 } : { width: 1280, height: 900 };
const tag = `${engine}-${vp}-${gpu}`;
mkdirSync(out, { recursive: true });
const r = { tag, steps: {} };

const args = engine === 'chromium' ? ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--use-angle=metal'] : [];
const browser = await pw[engine].launch({ args, headless: process.env.HEADED !== '1' });
const context = await browser.newContext({ viewport, deviceScaleFactor: vp === '390' ? 3 : 2, hasTouch: vp === '390' });
const page = await context.newPage();
const consoleLines = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleLines.push(`${m.type()}: ${m.text()}`.slice(0, 300)); });
if (gpu === 'cpu') {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }));
}
const step = async (name, fn) => {
  try { r.steps[name] = { ok: true, value: await fn() }; } catch (e) { r.steps[name] = { ok: false, error: String(e).slice(0, 400) }; }
};

await page.goto(URL_);
r.adapter = await page.evaluate(async () => {
  if (!navigator.gpu) return { webgpu: false };
  const a = await navigator.gpu.requestAdapter().catch((e) => String(e));
  if (!a || typeof a === 'string') return { webgpu: true, adapter: a ?? null };
  return { webgpu: true, adapter: { ...a.info, fallback: a.info?.isFallbackAdapter ?? a.isFallbackAdapter } };
});
r.runeLoadedBeforeOpen = await page.evaluate(() => performance.getEntriesByType('resource').some((e) => e.name.includes('zone_host')));
const t0 = Date.now();
await page.click('#open');
await step('firstContent', async () => {
  await page.waitForFunction(() => window.__spike.marks.firstContent || window.__spike.errors.length, null, { timeout: 45000 });
  return page.evaluate(() => { const { firstFrameBytes, ...rest } = window.__spike; return rest; });
});
r.wallToFirstContentMs = Date.now() - t0;
r.dom = await page.evaluate(() => ({
  runeCanvas: document.querySelectorAll('canvas[data-rune-canvas]').length,
  cpuCanvas: document.querySelectorAll('canvas[data-rune-cpu]').length,
  a11yMirror: document.querySelectorAll('[data-rune-a11y]').length,
  error: document.querySelector('pre[data-rune-error]')?.textContent?.slice(0, 300) ?? null,
}));
await page.screenshot({ path: join(out, `${tag}-first.png`) });

await step('markupIsText', () => page.evaluate(() => document.querySelectorAll('[data-rune-a11y] b, [data-rune-a11y] script').length));
await step('hostile', () => page.evaluate(() => window.__spikeHostile()));
await step('ariaSnapshot', () => page.locator('[data-rune-a11y]').first().ariaSnapshot({ timeout: 5000 }));
await step('axe', async () => {
  const res = await new AxeBuilder({ page }).include('#zone-host').analyze();
  return { violations: res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })), passes: res.passes.length };
});
const agenda = () => page.getByRole('heading', { level: 3 }).first().textContent({ timeout: 3000 });
await step('pointerClickDay15', async () => {
  const box = await page.getByRole('button', { name: '15', exact: true }).boundingBox({ timeout: 5000 });
  if (!box) throw new Error('no mirror box for day 15');
  if (vp === '390') await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => document.querySelector('[data-rune-a11y]')?.textContent?.includes('Tuesday 15 December'), null, { timeout: 5000 }).catch(() => {});
  return agenda();
});
await step('tabOrder', async () => {
  await page.locator('#open').focus();
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
    seen.push(await page.evaluate(() => {
      const a = document.activeElement;
      const id = a?.getAttribute('aria-activedescendant');
      const d = id ? document.getElementById(id) : null;
      return `${a?.tagName} -> ${d ? `${d.getAttribute('role') ?? d.tagName}:${d.getAttribute('aria-label') ?? d.textContent?.slice(0, 20)}` : 'none'}`;
    }));
  }
  return seen;
});
await step('keyboardNextMonth', async () => {
  const next = page.getByRole('button', { name: '›' });
  await next.focus({ timeout: 3000 }).catch(() => {});
  const focused = await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 160));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  return { focused, title: await page.getByRole('heading', { level: 2 }).first().textContent({ timeout: 3000 }) };
});
await step('textEntry', () => ime(page, engine, viewport, vp));
r.final = await page.evaluate(() => window.__spike);
delete r.final.firstFrameBytes;
await page.screenshot({ path: join(out, `${tag}-final.png`) });
r.console = consoleLines.slice(0, 20);
writeFileSync(join(out, `${tag}.json`), JSON.stringify(r, null, 2));
await browser.close();
console.log(JSON.stringify({ tag, wall: r.wallToFirstContentMs, adapter: r.adapter, dom: r.dom, ok: Object.fromEntries(Object.entries(r.steps).map(([k, v]) => [k, v.ok])) }));

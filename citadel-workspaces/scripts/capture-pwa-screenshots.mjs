/**
 * Regenerates the manifest's install-card screenshots (public/screenshots) from the production
 * build: `npm run build && node scripts/capture-pwa-screenshots.mjs`.
 *
 * A tool, not a gate. It replaced a Playwright spec that captured the dev server, which serves the
 * main checkout, holds the developer's accounts and has an agent on loopback: the shipped pictures
 * still showed the landing page retired months before, beside a "Manage Accounts" button.
 *
 * Captured where a visitor meets the app (lib/signed-out-world.mjs): a hosted origin, Chrome still
 * to ask about local-network access, the page running its own agent. Wide is a computer at
 * 1280×800; narrow is a Pixel 7, installed (the install card shows the app as it opens from the home
 * screen), past its first-run question about an invite. The sizes must match vite.config.ts's
 * manifest exactly: Chrome drops a screenshot whose size disagrees, silently.
 */
import { chromium, devices } from 'playwright';
import { join } from 'node:path';
import { spawnPreview } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';
import { SIGNED_OUT_ORIGIN, settle, signedOutContext } from './lib/signed-out-world.mjs';
import { standaloneInit } from './lib/mobile-onboarding-world.mjs';

const APP_ROOT = process.cwd();
const PORT = await freePort();
const SHOTS = [
  { file: 'wide.png', device: { viewport: { width: 1280, height: 800 } }, installed: false },
  { file: 'narrow.png', device: { ...devices['Pixel 7'], viewport: { width: 412, height: 915 }, deviceScaleFactor: 1 }, installed: true },
];

const preview = spawnPreview(APP_ROOT, PORT);
try {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch();
  for (const shot of SHOTS) {
    const context = await signedOutContext(browser, PORT, shot.device, { inPageAgent: true });
    const page = await context.newPage();
    if (shot.installed) await page.addInitScript(standaloneInit, false);
    await page.goto(`${SIGNED_OUT_ORIGIN}/`);
    if (shot.installed) await page.getByTestId('handoff-skip').click({ timeout: 30_000 });
    // A blank or error page screenshots fine too: the sign-in form must be on screen first.
    await page.getByTestId('login-form').waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(1_500);
    await settle(page);
    await page.screenshot({ path: join(APP_ROOT, 'public', 'screenshots', shot.file) });
    console.log(`  ${shot.file}  ${shot.device.viewport.width}x${shot.device.viewport.height}`);
    await context.close();
  }
  await browser.close();
} finally {
  preview.kill();
}

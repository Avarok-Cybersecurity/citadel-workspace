// Whether an engine has WebTransport on the E2E page (served from 127.0.0.1, a secure context):
// exit 0 if it does, 3 if it does not, anything else if the probe itself failed. ci.sh runs the
// WebTransport handovers only where it does; Chromium must, so there it stops the run instead.
//
// Usage: PLAYWRIGHT_FROM=... node wt-engine.mjs <origin> <engine>
import { playwrightFrom } from './drive.mjs';

const [origin, engine] = process.argv.slice(2);
if (!origin || !engine) throw new Error('usage: PLAYWRIGHT_FROM=... node wt-engine.mjs <origin> <engine>');
const browser = await playwrightFrom(process.env.PLAYWRIGHT_FROM)[engine].launch({ headless: true });
try {
    const page = await browser.newPage();
    await page.goto(`${origin}/e2e/index.html`);
    const has = await page.evaluate(() => isSecureContext && typeof WebTransport === 'function');
    console.log(`${engine}: ${has ? 'has' : 'has no'} WebTransport`);
    process.exitCode = has ? 0 : 3;
} finally {
    await browser.close();
}

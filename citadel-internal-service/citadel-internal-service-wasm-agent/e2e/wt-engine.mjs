// Whether an engine can open the WebTransport session the WebTransport handovers use: a session to
// the installed agent, pinned by the hash its menu-bar link carries, from the E2E page (served from
// 127.0.0.1, a secure context). Exit 0 if it opens, 3 if this engine cannot, anything else if the
// probe itself failed. ci.sh runs the WebTransport handovers only where it opens; Chromium must, so
// there it stops the run instead.
//
// The constructor alone is not the capability: Linux WebKit has `WebTransport` and refuses every
// pinned session, so a probe that only looked for it sent three handovers to fail at their first step.
//
// Usage: PLAYWRIGHT_FROM=... node wt-engine.mjs <origin> <engine> <e2e_agent> <agent port> <agent dir>
import { playwrightFrom } from './drive.mjs';

const [origin, engine, bin, port, dir] = process.argv.slice(2);
if (!origin || !engine || !bin || !port || !dir) {
    throw new Error('usage: PLAYWRIGHT_FROM=... node wt-engine.mjs <origin> <engine> <e2e_agent> <agent port> <agent dir>');
}
/** The app's own bound for a WebTransport session to become ready (page-installed.js WT_READY_MS). */
const WT_READY_MS = 5_000;
// handover-steps reads the transport when it loads: the agent then serves WebTransport, as in the steps.
process.env.E2E_INSTALLED_TRANSPORT = 'webtransport';
const { installedAgent } = await import('./handover-steps.mjs');

const agent = installedAgent(bin, Number(port), origin, dir);
await agent.start();
const browser = await playwrightFrom(process.env.PLAYWRIGHT_FROM)[engine].launch({ headless: true });
try {
    const page = await browser.newPage();
    await page.goto(`${origin}/e2e/index.html`);
    const link = /^wt:(\d{1,5})\.([0-9a-f]{64})$/.exec(agent.url);
    if (link === null) throw new Error(`the installed agent gave no WebTransport link: ${agent.url}`);
    const outcome = await page.evaluate(async ([wtPort, hashHex, readyMs]) => {
        if (!isSecureContext || typeof WebTransport !== 'function') return 'no WebTransport';
        const value = new Uint8Array(hashHex.match(/../g).map((b) => parseInt(b, 16)));
        try {
            const session = new WebTransport(`https://127.0.0.1:${wtPort}/citadel-agent/v1`, { serverCertificateHashes: [{ algorithm: 'sha-256', value }] });
            const timer = new Promise((_, reject) => setTimeout(() => reject(new Error(`not ready within ${readyMs} ms`)), readyMs));
            await Promise.race([session.ready, timer]);
            session.close();
            return 'opened';
        } catch (error) {
            return `refused: ${error?.name ?? 'Error'} ${error?.message ?? String(error)}`;
        }
    }, [link[1], link[2], WT_READY_MS]);
    console.log(`${engine}: a pinned WebTransport session to the installed agent ${outcome}`);
    process.exitCode = outcome === 'opened' ? 0 : 3;
} finally {
    await browser.close();
    agent.stop();
}

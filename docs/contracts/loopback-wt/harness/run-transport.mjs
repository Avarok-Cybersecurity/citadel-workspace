// Transport-level checks in Chromium, WebKit and Firefox against wt_test_agent (the production
// listener + certificate driver, schedule in seconds): connect, frames both ways, the announced
// hashes stored, rotation with overlap, a stale hash refused, and CSP connect-src enforced.
//   node run-transport.mjs [engine...]
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { ORIGIN, openEngine, freePort, spawnJsonLines, until, check, summary, delay } from './common.mjs';
import { fileURLToPath } from 'node:url';
/** The repository root: this file is in docs/contracts/loopback-wt/harness/. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const AGENT = ROOT + 'citadel-internal-service/target/debug/examples/wt_test_agent';
// The harness page: page-entry.ts bundled with the production transport and hash store, built
// fresh into the temp dir each run so it never goes stale or lands in the repository.
const OUT = mkdtempSync(`${tmpdir()}/loopback-wt-harness-`);
execFileSync(`${ROOT}node_modules/.bin/esbuild`, [fileURLToPath(new URL('./page-entry.ts', import.meta.url)), '--bundle', '--format=iife', `--outfile=${OUT}/page.js`], { stdio: 'inherit' });
const PAGE_JS = readFileSync(`${OUT}/page.js`, 'utf8');
const SWITCH_S = 12;
const ASK = JSON.stringify({ Request: { GetSessions: { request_id: '7d0c7e0e-3f7a-4a51-9a51-1f4c4f6c0e01' } } });

async function page(context, port, csp) {
  const p = await context.newPage();
  await p.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/h.js') return route.fulfill({ contentType: 'text/javascript', body: PAGE_JS });
    return route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': csp ?? `default-src 'self'; connect-src https://127.0.0.1:${port}` }, body: '<!doctype html><title>wt</title><script type="module" src="/h.js"></script>' });
  });
  await p.goto(`${ORIGIN}/`);
  await p.waitForFunction(() => window.__wt !== undefined);
  // Playwright's Firefox holds every request while a route is active, the WebTransport CONNECT
  // included (measured: never ready under a route, ready once it is removed). The page has loaded.
  await p.unrouteAll({ behavior: 'wait' });
  return p;
}

async function run(engine) {
  const port = await freePort();
  const agent = spawnJsonLines(AGENT, [String(port), ORIGIN, String(SWITCH_S)]);
  const { browser, context, label } = await openEngine(engine);
  const e = label;
  try {
    const first = await until('the first link', () => agent.lines[0]);
    const [h0, h1] = first.hashes;
    check(e, 'the agent announces the served hash and its successor from the start', first.hashes.length === 2 && h0 !== h1, JSON.stringify(first.hashes));
    const p = await page(context, port);
    const r = await p.evaluate(([port, h]) => window.__wt.connect(port, [h]), [port, h0]);
    check(e, 'connects with the link hash', r === 'connected', r);
    await p.evaluate((t) => window.__wt.send(t), ASK);
    const echoed = await until('the echo', () => p.evaluate(() => window.__wt.frames()[0]), 8000).catch(() => null);
    check(e, 'a frame goes out and comes back', echoed === ASK);
    const stored0 = await until('the store', async () => { const s = await p.evaluate((port) => window.__wt.stored(port), port); return s.length ? s : null; }, 8000).catch(() => []);
    check(e, 'both announced hashes are stored after connecting', JSON.stringify(stored0) === JSON.stringify([h0, h1]), JSON.stringify(stored0));

    const switched = await until('the switch', () => agent.lines.find((l) => l.hashes[0] === h1), (SWITCH_S + 5) * 1000);
    const h2 = switched.hashes[1];
    check(e, 'at the switch the agent serves the announced successor and announces the next at once', switched.hashes.length === 2 && ![h0, h1].includes(h2), JSON.stringify(switched.hashes));
    const pushed = await until('the new pair pushed live', async () => { const s = await p.evaluate((port) => window.__wt.stored(port), port); return s[0] === h1 && s.includes(h2) ? s : null; }, 8000).catch(() => null);
    check(e, 'the new pair is pushed over the live session and stored', pushed !== null, JSON.stringify(pushed));
    await delay(500);
    await p.evaluate(() => window.__wt.close());
    const again = await p.evaluate((port) => window.__wt.connect(port, 'stored'), port);
    check(e, 'after the switch the stored hashes still connect (overlap)', again === 'connected', again);
    const stored2 = await until('the store after the switch', async () => { const s = await p.evaluate((port) => window.__wt.stored(port), port); return s[0] === h1 && s.includes(h2) && !s.includes(h0) ? s : null; }, 8000).catch(() => null);
    check(e, 'the store follows the agent: the served hash first, the old one dropped', stored2 !== null, JSON.stringify(stored2));
    await p.evaluate(() => window.__wt.close());

    const stale = await p.evaluate(([port, h]) => window.__wt.connect(port, [h]), [port, h0]);
    check(e, 'a page holding only the old hash is refused (stale)', stale.startsWith('failed'), stale);
    // A page that stored the pair before the switch and was closed through it: its successor hash
    // is what is served now (a fresh page, so nothing was pushed to it).
    const offline = await page(context, port);
    const through = await offline.evaluate(([port, a, b]) => window.__wt.connect(port, [a, b]), [port, h0, h1]);
    check(e, 'a page closed through the switch connects with the pair it stored before', through === 'connected', through);
    await offline.evaluate(() => window.__wt.close());

    const blocked = await page(context, port, `default-src 'self'; connect-src 'self'`);
    const csp = await blocked.evaluate(([port, h]) => window.__wt.connect(port, [h]), [port, h1]);
    const v = await blocked.evaluate(() => window.__wt.violations());
    check(e, 'CSP connect-src without https://127.0.0.1:<port> blocks WebTransport', csp.startsWith('failed') && v.some((x) => x.includes('connect-src')), `${csp}; ${JSON.stringify(v)}`);
    await p.screenshot({ path: `${OUT}/transport-${engine}.png` });
  } catch (err) {
    check(e, 'harness', false, err.message);
  } finally {
    await browser.close();
    agent.child.kill();
  }
}

const engines = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit', 'firefox'];
for (const engine of engines) await run(engine);
process.exit(summary() ? 0 : 1);

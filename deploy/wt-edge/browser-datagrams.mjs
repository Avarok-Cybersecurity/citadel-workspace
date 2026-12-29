/**
 * Datagrams through every WebTransport relay's measurement session (`/probe`), from one real
 * browser engine, with no settle: the per-browser measurement docs/plans/vpn/15-webtransport-datagrams.md
 * §15.5 requires before WebTransport datagrams are on by default in that browser.
 *
 *   node browser-datagrams.mjs --engine chromium|firefox|webkit --environment production|staging
 *
 * The relays are the servers deploy/turn/inventory.json marks `webtransport`, at <id>.<wt_domain>;
 * the page is the environment's apex (deploy/contract/environments/<name>.json), a secure origin.
 * For each relay and each size (datagram-verdict.mjs SIZES) it opens a fresh session and, from the
 * moment it is ready, sends COUNT numbered datagrams INTERVAL_MS apart, counting the echoes. It
 * prints the table (and appends it to $GITHUB_STEP_SUMMARY) and exits 1 if any size at or under
 * the 1200-byte budget lost more than MAX_LOSS through any relay, or a session did not open.
 *
 * The same loop as deploy/wt-edge/examples/datagram_loss.rs, the native measurement. WebKit's
 * writable side is `datagrams.createWritable()`, the others' `datagrams.writable`: both are tried.
 * It only reads the probe, which the edge closes on its own after 30 s; each session here lasts
 * about 6 s. Never run it on the shared Mac: Playwright installs browsers under ~/Library.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNT, INTERVAL_MS, SIZES, failures, summarise, table } from './datagram-verdict.mjs';
import { measure } from './datagram-page.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const required = (name) => args[name] ?? (console.error(`--${name} is required`), process.exit(2));
const engine = required('engine');
if (!['chromium', 'firefox', 'webkit'].includes(engine)) throw new Error('--engine is chromium, firefox or webkit');
const environment = required('environment');
const { apex } = JSON.parse(readFileSync(join(ROOT, 'deploy', 'contract', 'environments', `${environment}.json`), 'utf8'));
const inventory = JSON.parse(readFileSync(join(ROOT, 'deploy', 'turn', 'inventory.json'), 'utf8'));
const relays = inventory.servers.filter((s) => s.webtransport === true).map((s) => s.id);
if (relays.length === 0) throw new Error('deploy/turn/inventory.json marks no server webtransport: nothing to measure');

const browser = await playwright[engine].launch();
const results = [];
try {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`https://${apex}/`, { waitUntil: 'domcontentloaded' });
  for (const relay of relays) {
    const url = `https://${relay}.${inventory.wt_domain}/probe`;
    const summaries = [];
    let error = null;
    for (const size of SIZES) {
      const r = await page.evaluate(measure, { url, size, count: COUNT, interval: INTERVAL_MS });
      if (r.error) {
        error = `${size} bytes: ${r.error}`;
        break;
      }
      summaries.push(summarise({ size, maxDatagramSize: r.maxDatagramSize, readyMs: r.readyMs, sends: r.sends }));
    }
    results.push(error ? { relay, error } : { relay, summaries });
  }
} finally {
  await browser.close();
}

const report = table(`${engine} ${browser.version()}`, results);
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
const problems = results.flatMap((r) => (r.error ? [`${engine} via ${r.relay}: ${r.error}`] : failures(engine, r.relay, r.summaries)));
problems.forEach((p) => console.error(`::error::${p}`));
process.exit(problems.length === 0 ? 0 : 1);

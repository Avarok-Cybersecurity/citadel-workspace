// The built UI against the shipped agent binary (throwaway port, scratch data dir), in Chromium,
// WebKit and Firefox: the menu-bar link connects and is taken out of the address bar and history,
// never reaching a server; the announced hash is stored only after it worked; a link hash cannot
// displace a good stored one; a stale store with no link offers the one recovery action; a fresh
// link recovers it.   node run-app.mjs [engine...]
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { pw, freePort, until, check, summary, delay } from './common.mjs';
import { serveApp } from './serve-app.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

/** A self-signed certificate for the page's hostname, made for this run in a temp dir. */
function throwawayTls() {
  const dir = mkdtempSync(`${tmpdir()}/loopback-wt-tls-`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1',
    '-subj', '/CN=work.avarok.net', '-addext', 'subjectAltName=DNS:work.avarok.net',
    '-keyout', `${dir}/tls.key`, '-out', `${dir}/tls.crt`], { stdio: 'ignore' });
  return { cert: `${dir}/tls.crt`, key: `${dir}/tls.key` };
}
import { fileURLToPath } from 'node:url';
/** The repository root: this file is in docs/contracts/loopback-wt/harness/. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const AGENT = ROOT + 'target/debug/citadel-workspace-internal-service';
const STUN = 'stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302'; // .env.example's three
const shots = `${mkdtempSync(`${tmpdir()}/loopback-wt-shots-`)}/`;

function startAgent(port, root, origin) {
  const data = `${root}/data`;
  const child = spawn(AGENT, ['--bind', `127.0.0.1:${port}`, '--backend', 'filesystem', '--data-dir', data, '--allowed-origins', origin,
    '--tenant-host-suffix', '.work.avarok.net', '--stun-servers', STUN, '--identity-unlock-idle-secs', '900', '--direct-path', 'probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000', '--webtransport', 'off'],
    { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: process.env.PATH, HOME: `${root}/home`, TMPDIR: root } });
  let log = ''; child.stderr.on('data', (d) => { log += d; });
  return { child, log: () => log, link: () => until('the agent link', () => { const f = `${data}/loopback-wt/link`; const t = existsSync(f) && readFileSync(f, 'utf8'); return t && t.endsWith('\n') ? t.trim() : null; }) };
}
const stop = async (a) => { a.child.kill(); await new Promise((r) => a.child.once('exit', r)); };

const WRAP = `(() => { const W = window.WebTransport; if (!W) return; window.__wtLog = [];
  window.WebTransport = function (url, opts) { const hs = (opts?.serverCertificateHashes ?? []).map((h) => Array.from(new Uint8Array(h.value.buffer ?? h.value, h.value.byteOffset ?? 0, 32)).map((b) => b.toString(16).padStart(2, '0')).join(''));
    window.__wtLog.push(hs); return new W(url, opts); }; window.WebTransport.prototype = W.prototype; })();`;
const stored = (p) => p.evaluate(() => new Promise((res) => { const r = indexedDB.open('citadel-loopback-wt', 1); r.onupgradeneeded = () => r.result.createObjectStore('hashes');
  r.onsuccess = () => { const g = r.result.transaction('hashes').objectStore('hashes').get('installed-agent'); g.onsuccess = () => { res(g.result?.hashes ?? []); r.result.close(); }; }; }));

async function run(engine) {
  const webPort = await freePort(), agentPort = await freePort();
  // A real hostname: on localhost the app takes its dev path (same-origin /ws). Chromium and
  // WebKit reach it through a route to the logging server; Playwright's Firefox stalls every
  // request (WebTransport's included) while a route is set, so it resolves the name to 127.0.0.1
  // and trusts the harness's own server certificate (pinning is checked by the stale step).
  const viaRoute = engine !== 'firefox';
  const origin = viaRoute ? 'https://work.avarok.net' : `https://work.avarok.net:${webPort}`;
  const root = `${process.env.TMPDIR ?? '/tmp'}/wt-app-${engine}-${process.pid}`;
  rmSync(root, { recursive: true, force: true }); mkdirSync(`${root}/home`, { recursive: true });
  const web = await serveApp(webPort, `https://127.0.0.1:${agentPort}`, viaRoute ? undefined : throwawayTls());
  let agent = startAgent(agentPort, root, origin);
  const browser = await pw[engine].launch(viaRoute ? {} : { firefoxUserPrefs: { 'network.dns.forceResolve': '127.0.0.1' } });
  const e = `${engine} ${browser.version()}`;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: !viaRoute });
    if (viaRoute) await context.route('https://work.avarok.net/**', async (route) => {
      const u = new URL(route.request().url());
      const response = await route.fetch({ url: `http://127.0.0.1:${webPort}${u.pathname}${u.search}` });
      await route.fulfill({ response });
    });
    // Nothing else leaves the machine: under a route a request to any other host is refused;
    // Firefox's forceResolve already sends every name to 127.0.0.1.
    if (viaRoute) await context.route((url) => !['work.avarok.net', '127.0.0.1'].includes(url.hostname), (route) => route.abort());
    if (engine === 'chromium') {
      // The person answered Allow to Chrome's Local Network Access prompt (the explainer is checked
      // apart from this). Browser.setPermission targets the default context, not this one: measured.
      if (!process.env.ASK) await context.grantPermissions(['local-network-access'], { origin });
    }
    await context.addInitScript(WRAP);
    const requests = [];
    context.on('request', (r) => requests.push(r.url()));
    // Each step is a new tab, as the menu bar opens one: a fragment-only goto in the same tab is a
    // same-document navigation and would never run the page's bootstrap again.
    let page = await context.newPage();
    const tab = async (url) => { await page.close(); page = await context.newPage(); if (process.env.DIAG) page.on('console', (m) => console.log(`  console.${m.type()}: ${m.text().slice(0, 300)}`)); await page.goto(url); };
    if (process.env.DIAG) page.on('console', (m) => console.log(`  console.${m.type()}: ${m.text().slice(0, 300)}`));
    const [, h0] = (await agent.link()).split('.');

    // 1. The menu-bar link, fresh browser.
    await page.goto(`${origin}/#wt=${agentPort}.${h0}`);
    const s1 = await until('the hash stored', async () => { const s = await stored(page); return s.length ? s : null; }, 30000).catch(() => []);
    check(e, 'the link connects and its hash is stored only after the agent announced it', s1.length === 2 && s1[0] === h0, JSON.stringify(s1));
    const href = await page.evaluate(() => location.href);
    check(e, 'the #wt= fragment is gone from the address bar', !href.includes('wt=') && !href.includes(h0), href);
    const histHasIt = await page.evaluate(() => JSON.stringify(history.state ?? null).includes('wt=') || location.hash.includes('wt='));
    check(e, 'and from the history entry (replaced, not pushed)', !histHasIt);
    const leaked = web.seen.filter((r) => r.url.includes('wt=') || r.url.includes(h0) || r.headers.includes(h0)).length + requests.filter((u) => u.includes('wt=') || u.includes(h0)).length;
    check(e, 'the fragment and hash never reached a server (server log + every request the page made)', leaked === 0, `${web.seen.length} server requests, ${requests.length} page requests`);
    await page.screenshot({ path: `${shots}app-${engine}-connected.png` });

    // 2. A link hash cannot displace the good stored one.
    const bogus = 'ab'.repeat(32);
    await tab(`${origin}/#wt=${agentPort}.${bogus}`);
    await delay(4000);
    const log2 = await page.evaluate(() => window.__wtLog ?? []);
    const s2 = await stored(page);
    check(e, 'with a stored hash, the first session tries the stored hash and not the link', log2.length > 0 && log2[0].includes(h0) && !log2[0].includes(bogus), JSON.stringify(log2));
    check(e, 'the link hash is never stored over the good one', JSON.stringify(s2) === JSON.stringify(s1) && !s2.includes(bogus), JSON.stringify(s2));
    // The recovery is the connection dialog's "menu-bar-recovery" state (lib/connection-states/connection-states.ts).
    const recovery = () => page.locator('[data-testid="connection-retry-modal"][data-state-kind="menu-bar-recovery"]');
    check(e, 'no recovery state while the stored hash works', !(await recovery().isVisible()));

    // 3. Stale: the agent's certificates are gone (a reinstall); the page has no link.
    await stop(agent);
    rmSync(`${root}/data/loopback-wt`, { recursive: true, force: true });
    agent = startAgent(agentPort, root, origin);
    const [, h1] = (await agent.link()).split('.');
    await tab(`${origin}/`);
    const shown = await recovery().waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false);
    const text = shown ? await recovery().innerText() : '';
    check(e, 'every stored hash stale and no link: the one recovery action is offered', shown && /menu bar/i.test(text), text.replace(/\s+/g, ' ').slice(0, 160));
    // Visible is not enough: the state must be what the person sees and can press. The element at
    // its primary button's centre must be inside the dialog, and nothing offers a download.
    await delay(3000);
    const onTop = shown && await page.evaluate(() => {
      const n = document.querySelector('[data-testid="connection-retry-modal"]');
      const b = n?.querySelector('[data-testid="connection-primary"]')?.getBoundingClientRect();
      return b !== undefined && n.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
    const download = shown && await recovery().locator('a[data-testid^="agent-download-"]').count() > 0;
    check(e, 'and it is the only thing asked of the person: on top, no download of the agent they have', onTop && !download, `onTop=${onTop} download=${download}`);
    await page.screenshot({ path: `${shots}app-${engine}-stale.png` });

    // 4. The menu bar opens a fresh link: recovered, and the store follows the agent.
    await tab(`${origin}/#wt=${agentPort}.${h1}`);
    const s4 = await until('the new hash stored', async () => { const s = await stored(page); return s[0] === h1 ? s : null; }, 30000).catch(async () => stored(page));
    check(e, 'a fresh link recovers, and the stored set becomes the new certificate', s4.length === 2 && s4[0] === h1 && !s4.includes(h0), JSON.stringify(s4));
    check(e, 'the recovery state is gone after reconnecting', !(await recovery().isVisible()));
  } catch (err) {
    check(e, 'harness', false, err.stack?.split('\n').slice(0, 3).join(' | '));
  } finally {
    await browser.close(); await stop(agent); web.server.close();
    rmSync(root, { recursive: true, force: true });
  }
}
const engines = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit', 'firefox'];
for (const engine of engines) await run(engine);
process.exit(summary() ? 0 : 1);

#!/usr/bin/env node
/**
 * Real, released browsers against a local agent, over the W3C WebDriver protocol, so nothing is
 * installed and the browser is the one people have.
 *
 *   browse.mjs ways  <driver url> <chrome|firefox|safari> <page url> <agent port> <link file>
 *       opens the page and connects on each way in; prints {webtransport, bridge, native}, each
 *       "served in N ms" or "refused in N ms: why".
 *   browse.mjs page  (as ways)
 *       lets the page's own released code choose (RELEASED_PAGE: released_page.ts, bundled), with
 *       the certificate hash already in its store; prints {winner, chosenAfterMs, first}.
 *   browse.mjs trace <driver url> <browser> <Cloudflare /cdn-cgi/trace url>
 *       prints {kex, tls}: what the browser agreed with that site. The two lines are picked inside the
 *       browser, so the page's other lines (the machine's address is one) never reach this program.
 *
 * "served" means the agent's first message arrived. Node's own fetch, no packages.
 */
import { readFileSync } from 'node:fs';

const [mode, driver, browser, page, port, link] = process.argv.slice(2);
const CAPABILITIES = {
  chrome: { browserName: 'chrome', 'goog:chromeOptions': { args: ['--headless=new', '--no-first-run', '--disable-dev-shm-usage'] } },
  firefox: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'] } },
  safari: { browserName: 'safari' },
};
const call = async (method, path, body) => {
  // geckodriver answers a body of any other type with an error; chromedriver takes it.
  const headers = { 'content-type': 'application/json' };
  const r = await fetch(`${driver}${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const { value } = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${value.error}: ${value.message}`);
  return value;
};

const inPage = {
  trace() {
    const lines = document.body.innerText.split('\n').map((l) => l.trim());
    const said = (key) => lines.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1, key.length + 41) || 'not said';
    return { kex: said('kex'), tls: said('tls') };
  },
  page(port, hash, done) {
    window.reach(port, hash).then(done, (e) => done({ failed: String(e) }));
  },
  async ways(port, hash, done) {
    const timed = async (attempt) => {
      const start = performance.now();
      const late = new Promise((_, no) => setTimeout(() => no(new Error('nothing within 15 s')), 15000));
      try {
        await Promise.race([attempt(), late]);
        return `served in ${Math.round(performance.now() - start)} ms`;
      } catch (e) {
        return `refused in ${Math.round(performance.now() - start)} ms: ${e.message ?? e}`;
      }
    };
    const socket = (url) => () => new Promise((yes, no) => {
      const s = new WebSocket(url);
      s.onmessage = () => yes();
      s.onclose = (e) => no(new Error(`close ${e.code} ${JSON.stringify(e.reason)}`));
    });
    done({
      webtransport: typeof WebTransport === 'undefined' ? 'no WebTransport in this browser' : await timed(async () => {
        const value = Uint8Array.from(hash.match(/../g), (h) => parseInt(h, 16));
        const t = new WebTransport(`https://127.0.0.1:${port}/citadel-agent/v1`, { serverCertificateHashes: [{ algorithm: 'sha-256', value }] });
        t.closed.catch(() => {});
        await t.ready;
        const { readable, writable } = await t.createBidirectionalStream();
        // The start of a frame: opening a stream alone sends nothing the agent could see, and an
        // empty frame is answered by ending the session.
        await writable.getWriter().write(new Uint8Array(1));
        const { value: first, done: ended } = await readable.getReader().read();
        if (ended || !first?.length) throw new Error('the session ended before the first message');
      }),
      bridge: await timed(socket(`wss://local.avarok.net:${port}/`)),
      native: await timed(socket(`ws://127.0.0.1:${port}/`)),
    });
  },
};

const opens = () => call('POST', '/session', { capabilities: { alwaysMatch: CAPABILITIES[browser] } });
// A runner's Safari that did not start in time does the second time. Nothing of the agent is asked before this.
const { sessionId, capabilities } = await opens().catch((e) => {
  if (!/timed out while connecting to a Safari instance/.test(e.message)) throw e;
  console.error(`Safari did not start, asked once more: ${e.message}`);
  return opens();
});
try {
  await call('POST', `/session/${sessionId}/timeouts`, { script: 55_000 });
  await call('POST', `/session/${sessionId}/url`, { url: page });
  if (mode === 'trace') {
    const script = `return (function ${inPage.trace})();`;
    console.log(JSON.stringify(await call('POST', `/session/${sessionId}/execute/sync`, { script, args: [] })));
  } else await connect(sessionId, capabilities);
} finally {
  await call('DELETE', `/session/${sessionId}`).catch(() => {});
}

async function connect(sessionId, capabilities) {
  const hash = readFileSync(link, 'utf8').trim().split('.')[1];
  if (mode === 'page') await call('POST', `/session/${sessionId}/execute/sync`, { script: readFileSync(process.env.RELEASED_PAGE, 'utf8') + ';', args: [] });
  const script = `(${inPage[mode].toString().replace(/^(async )?(\w+)\(/, '$1function $2(')})(...arguments)`;
  const value = await call('POST', `/session/${sessionId}/execute/async`, { script, args: [Number(port), hash] });
  console.log(JSON.stringify({ browser, version: capabilities.browserVersion, result: value }));
}

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
/** The repository root: this file is in docs/contracts/loopback-wt/harness/. */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const require = createRequire(ROOT + 'package.json');
export const pw = require('playwright');
export const ORIGIN = 'https://work.avarok.net';
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** A port free on TCP now; never the owner's 12345. */
export function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port === 12345 ? freePort() : port)); });
  });
}

/** Launch an engine with a context whose https://work.avarok.net is served by `serve(route)`. */
export async function openEngine(engine) {
  const browser = await pw[engine].launch();
  const context = await browser.newContext();
  if (engine === 'chromium') {
    // Chrome's Local Network Access prompt, answered Allow for the hosted origin, as a person would.
    await context.grantPermissions(['local-network-access'], { origin: ORIGIN });
  }
  return { browser, context, label: `${engine} ${browser.version()}` };
}

/** Spawn a process and collect its JSON stdout lines. */
export function spawnJsonLines(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  const lines = [];
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { lines.push(JSON.parse(l)); } catch { /* not json */ } } });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  return { child, lines, stderr: () => err };
}

export async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await delay(100); }
}

const results = [];
export function check(engine, name, ok, detail = '') {
  results.push({ engine, name, ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${engine}] ${name}${detail ? ` — ${detail}` : ''}`);
}
export function summary() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0;
}

/**
 * The dev ui container's healthcheck (docker-compose.yml) must prove Vite answers with the app
 * shell. Without one, `docker compose up --wait` called the container ready while vite.config.ts
 * had thrown at startup (#361), and every spec after it failed with nothing in the logs.
 *
 * This runs the compose file's own probe -- the command, unchanged but for its port -- against a
 * real Vite: one whose config throws, one that serves the UI's index.html, and the cases between.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';

const ROOT = join(import.meta.dirname, '..', '..');
const UI = join(ROOT, 'citadel-workspaces');
const VITE = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const UI_PORT = '5291';
const SCRATCH = mkdtempSync(join(tmpdir(), 'ui-healthcheck-'));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));

const probe = () => {
  const { test: command } = load(readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8')).services.ui.healthcheck ?? {};
  assert.ok(Array.isArray(command) && command[0] === 'CMD' && command[1] === 'node', 'the ui healthcheck is a node probe in exec form');
  assert.ok(command.join(' ').includes(`127.0.0.1:${UI_PORT}/`), `it asks Vite's port, ${UI_PORT}`);
  return command.slice(1);
};
// Asynchronous: a synchronous spawn would block this process, and a stub server in it could never answer.
const healthy = (port) => new Promise((resolve) => {
  const [cmd, ...args] = probe().map((a) => a.replaceAll(`127.0.0.1:${UI_PORT}/`, `127.0.0.1:${port}/`));
  execFile(cmd === 'node' ? process.execPath : cmd, args, { timeout: 10_000 }, (error) => resolve(error === null));
});

async function freePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

/**
 * Vite on `port` with `config` (a file body), until it exits or `ready()` holds; `held`: whether it did.
 * What `ready()` found is the answer: the first page request sets Vite transforming the whole app in the
 * thread that answers, so asking again took over the probe's 10 seconds on a busy Mac.
 */
async function vite(t, config, port, ready) {
  const file = join(mkdtempSync(join(SCRATCH, 'cfg-')), 'vite.config.mjs');
  writeFileSync(file, config);
  const child = spawn(process.execPath, [VITE, '--config', file, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: UI, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  let exited = false;
  child.on('exit', () => { exited = true; });
  const deadline = Date.now() + 60_000;
  let held = false;
  while (!exited && !(held = await ready()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
  return { exited, held };
}

test('nothing listening on the port is unhealthy', async () => {
  assert.equal(await healthy(await freePort()), false);
});

test('a vite.config that throws makes the container unhealthy', async (t) => {
  const port = await freePort();
  const { exited } = await vite(t, "throw new Error('vite.config.ts threw at startup');\n", port, async () => false);
  assert.equal(exited, true, 'Vite exits on a config that throws');
  assert.equal(await healthy(port), false);
});

test('Vite serving the UI shell is healthy', async (t) => {
  const port = await freePort();
  assert.deepEqual(await vite(t, `export default { root: ${JSON.stringify(UI)}, logLevel: 'silent' };\n`, port, () => healthy(port)), { exited: false, held: true });
});

test('something else answering 200 on the port is not Vite serving the app: unhealthy', async (t) => {
  const server = createServer((_, res) => res.end('<html>not the app</html>'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  assert.equal(await healthy(server.address().port), false);
});

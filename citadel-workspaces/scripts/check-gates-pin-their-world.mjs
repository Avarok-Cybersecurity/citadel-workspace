/**
 * Every browser-driving gate must pin the world it measures.
 *
 * `vite preview` proxies `/ws` to `127.0.0.1:${AGENT_PORT ?? 12345}`: a
 * developer's live stack locally, nothing at all in CI. A gate that spawns the
 * preview without deciding which of those it wants is measuring two different
 * applications, and the difference is not cosmetic — with no agent the
 * "Connection Failed" modal opens over the screen and traps focus, so anything
 * scoped to a dialog lands on the modal instead.
 *
 * That was found once, in check-accessibility.mjs, after it failed in CI and
 * passed locally with identical code. Four other gates had the same shape and
 * none of them had failed yet — which is the whole problem: they were green
 * about the wrong screen.
 *
 * So the rule is the shared spawn, not a hand-rolled one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)));

/**
 * check-agent-down.mjs owns this decision on purpose: the agent being down IS
 * its subject, and it varies the port deliberately across its own cases.
 * prove-the-screen-is-never-held.mjs likewise: which agent answers the port, and
 * how late, is what it measures, so it points the preview at its own slow proxy.
 * prove-the-page-hands-over.mjs too: an installed agent appearing on the port, and dying, is
 * what it measures, so it points the dev server at its own agent and proxy.
 * prove-a-tab-refused-the-store-follows.mjs too: no installed agent is its premise, so it
 * points the preview at a port it chose and nothing listens on.
 * prove-the-sign-in-stays-open-while-the-agent-is-chosen.mjs too, for the same premise.
 */
const OWNS_ITS_WORLD = ['check-agent-down.mjs', 'prove-the-screen-is-never-held.mjs', 'prove-the-page-hands-over.mjs', 'prove-a-tab-refused-the-store-follows.mjs',
  'prove-the-sign-in-stays-open-while-the-agent-is-chosen.mjs'];

const problems = [];
let checked = 0;
let served = 0;

for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith('.mjs'))) {
  const source = readFileSync(join(SCRIPTS, file), 'utf-8');
  // A HAND-ROLLED spawn, by its argument list -- not the absence of an import.
  //
  // The first version asked whether the file mentioned `spawnPreview` at all,
  // which an import line satisfies on its own. Its control -- restoring a raw
  // spawn in a file that still imported the helper -- passed, so the rule could
  // not fail for the thing it exists to catch.
  const handRolled = /'vite',\s*'preview'/.test(source);
  // A gate that serves dist/ by a road of its own (its own preview, or the static server) asks
  // for the page's WASM client itself; the shared spawn asks for everyone else. Without the
  // client no agent of either kind starts, and the gate measures that instead of its subject:
  // ui-browser-gates did, for the whole of release #442's CI (lib/dist-wasm-client.mjs).
  const servesDistItself = file.startsWith('check-') && (handRolled || /\bserveStatic\(/.test(source));
  if (servesDistItself) {
    served += 1;
    if (!/\b(assertDistServesItsWasmClient|wasmClientProblem)\(/.test(source)) {
      problems.push(`${file}: serves dist/ itself and never asks whether it holds the WASM client (lib/dist-wasm-client.mjs)`);
    }
  }
  if (!handRolled && !source.includes('spawnPreview')) continue;
  if (OWNS_ITS_WORLD.includes(file)) continue;
  checked += 1;
  if (!handRolled) continue;
  problems.push(`${file}: spawns its own preview, so its agent port is whatever happens to be running`);
}

const sharedSpawn = readFileSync(join(SCRIPTS, 'lib', 'preview-world.mjs'), 'utf-8');
if (!/function previewProcess\([^)]*\) \{\n(\s*\/\/[^\n]*\n)*\s*assertDistServesItsWasmClient\(appRoot\);/.test(sharedSpawn)) {
  problems.push('lib/preview-world.mjs: the shared spawn no longer asks whether dist/ holds the WASM client before it serves it');
}

if (checked === 0 || served === 0) {
  console.error('\n  No gate serves a preview — this check is measuring nothing.\n');
  process.exit(1);
}

if (problems.length > 0) {
  console.error('\n  Gates that do not pin the world they measure:\n');
  for (const problem of problems) console.error(`    ${problem}`);
  console.error('');
  process.exit(1);
}

console.log(`  ${checked} browser gate(s) pin the agent port; the shared spawn and ${served} gate(s) that serve dist/ themselves ask for the WASM client  ok`);

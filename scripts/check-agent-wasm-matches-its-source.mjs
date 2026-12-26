#!/usr/bin/env node
// The committed in-page agent (citadel-workspace-client-ts/agent-pkg) was built from this
// checkout's citadel-internal-service/, and is the build that stamped it.
//
// The agent pkg is what a phone runs in a Web Worker: the whole agent compiled to wasm32. Like
// the client pkg (check-wasm-matches-its-source.mjs) it is a tracked binary that only CI builds
// (wasm-rebuild-diff, by scripts/regenerate-committed-pkg.sh), so an agent change that leaves it
// behind ships phones an older agent -- a fix in the diff and absent on every phone. The stamp's
// first line names every tree scripts/agent-source-trees.txt lists (the agent's whole folder and the
// SDK crates it compiles), the second the pkg's content hash.
//
// A source change is pushed first and its binary follows: no Mac build matches the pinned Linux one,
// so validate's wasm-rebuild-diff job builds it and uploads it when it differs. That is why neither
// hook runs this gate (lib/preflight-ci-only.mjs) and CI does.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pkgContentHash, CONTENT_PREFIX } from './lib/pkg-content-hash.mjs';
import { releaseProducerFailure } from './lib/wasm-producer-gate.mjs';
import { listedPaths, sourceTreeIds } from './lib/source-trees.mjs';
import { notInABinary } from './lib/in-no-agent.mjs';

const PKG = 'citadel-workspace-client-ts/agent-pkg';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAMP = `${PKG}/.wasm-source-tree`;

let actual;
try {
  actual = sourceTreeIds(ROOT, 'citadel-internal-service', listedPaths(join(ROOT, 'scripts', 'agent-source-trees.txt')), notInABinary(ROOT)).join(' ');
} catch (error) {
  console.error(`FAIL: cannot hash the agent's source (scripts/agent-source-trees.txt): ${error.message}.`);
  process.exit(1);
}
if (!existsSync(STAMP)) {
  console.error(`::error file=${STAMP}::missing`);
  console.error('\nFAIL: no in-page agent pkg, or no stamp naming the agent it was built from.');
  console.error('Commit the agent-pkg-rebuilt artifact of the wasm-rebuild-diff job (docs/WASM_SYNC.md).');
  process.exit(1);
}
const [recorded = '', recordedContent = ''] = readFileSync(STAMP, 'utf8').trim().split('\n');
if (recorded !== actual) {
  console.error(`::error file=${STAMP}::the committed in-page agent was built from other agent source`);
  console.error(`\nFAIL: stamped ${recorded}\n  the source here is ${actual}.`);
  console.error('Commit the agent-pkg-rebuilt artifact of the wasm-rebuild-diff job, stamp included (docs/WASM_SYNC.md).');
  process.exit(1);
}
if (!recordedContent.startsWith(CONTENT_PREFIX) || recordedContent !== pkgContentHash(PKG)) {
  console.error(`::error file=${STAMP}::the committed agent pkg is not the one its stamp's build produced`);
  console.error(`\nFAIL: ${PKG} was changed after the build that stamped it (stamped ${recordedContent || 'nothing'}).`);
  process.exit(1);
}
const producer = releaseProducerFailure(`${PKG}/citadel_internal_service_wasm_agent_bg.wasm`);
if (producer !== null) {
  console.error(`::error file=${STAMP}::the committed in-page agent was not made by the wasm-bindgen release`);
  console.error(`\nFAIL: ${producer}`);
  process.exit(1);
}
console.log(`OK: the committed in-page agent matches agent tree ${actual.slice(0, 12)}, its stamp's bytes, and the wasm-bindgen release.`);

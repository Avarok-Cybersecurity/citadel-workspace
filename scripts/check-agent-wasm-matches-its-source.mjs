#!/usr/bin/env node
// The committed in-page agent (citadel-workspace-client-ts/agent-pkg) was built from the agent
// commit the parent points at, and is the build that stamped it.
//
// The agent pkg is what a phone runs in a Web Worker: the whole agent compiled to wasm32. Like
// the client pkg (check-wasm-matches-its-source.mjs) it is a tracked binary that only CI builds
// (wasm-rebuild-diff, by scripts/regenerate-committed-pkg.sh), so a pointer move that leaves it
// behind ships phones an agent the parent does not name -- a fix in the diff and absent on every
// phone. The stamp's first line is the agent commit's root tree (scripts/lib/agent-wasm-pkg.sh
// says why the whole tree), the second the pkg's content hash.
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pkgContentHash, CONTENT_PREFIX } from './lib/pkg-content-hash.mjs';
import { releaseProducerFailure } from './lib/wasm-producer-gate.mjs';

const PKG = 'citadel-workspace-client-ts/agent-pkg';
const STAMP = `${PKG}/.wasm-source-tree`;

let actual;
try {
  actual = execFileSync('git', ['-C', 'citadel-internal-service', 'rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
} catch {
  console.error('FAIL: cannot read the citadel-internal-service commit. Is the submodule populated?');
  process.exit(1);
}
if (!existsSync(STAMP)) {
  console.error(`::error file=${STAMP}::missing`);
  console.error('\nFAIL: no in-page agent pkg, or no stamp naming the agent it was built from.');
  console.error('Dispatch wasm-rebuild-diff for this agent commit and commit its agent-pkg-rebuilt artifact.');
  process.exit(1);
}
const [recorded = '', recordedContent = ''] = readFileSync(STAMP, 'utf8').trim().split('\n');
if (recorded !== actual) {
  console.error(`::error file=${STAMP}::the committed in-page agent was built from another agent commit`);
  console.error(`\nFAIL: stamped tree ${recorded}, the agent here is ${actual}.`);
  console.error('Dispatch wasm-rebuild-diff with agent_ref set to this pointer and commit its agent-pkg-rebuilt artifact.');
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

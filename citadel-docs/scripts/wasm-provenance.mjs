// Writes OUT/PROVENANCE.json beside the artefacts scripts/build-wasm.sh built into OUT: the source
// commit (and whether the checkout was clean, so a build of uncommitted source never passes for
// one of the commit), the toolchain, the path labels the build mapped, and each shipped file's
// sha256. The UI's scripts/build-cdoc-engine.mjs vendors from it and refuses an unclean build.
//   node scripts/wasm-provenance.mjs OUT <remap label>...
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out, ...remapLabels] = process.argv.slice(2);
if (!out) throw new Error('usage: node scripts/wasm-provenance.mjs OUT <remap label>...');
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const names = readFileSync('crates/cdoc-wasm/artefacts.txt', 'utf8')
  .split('\n')
  .map((line) => line.trim().split(/\s+/)[0])
  .filter((name) => name && !name.startsWith('#'));
const artefacts = Object.fromEntries(names.map((name) => {
  const wasm = join(out, `cdoc_wasm_${name}_bg.wasm`);
  return [name, {
    wasm_sha256: sha(wasm),
    wasm_bytes: statSync(wasm).size,
    glue_sha256: sha(join(out, `cdoc_wasm_${name}.js`)),
    dts_sha256: sha(join(out, `cdoc_wasm_${name}.d.ts`)),
  }];
}));
const provenance = {
  citadel_docs_commit: run('git', ['rev-parse', 'HEAD']),
  clean: run('git', ['status', '--porcelain']) === '',
  rustc: run('rustc', ['--version']),
  wasm_bindgen_version: run('wasm-bindgen', ['--version']).split(' ')[1],
  wasm_opt_version: run('wasm-opt', ['--version']).split(' ')[2],
  remapped_to: remapLabels,
  artefacts,
};
writeFileSync(join(out, 'PROVENANCE.json'), `${JSON.stringify(provenance, null, 2)}\n`);

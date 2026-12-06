// What scripts/lib/cdoc-engine-vendor.mjs vendors from a build, over an in-memory build and
// source tree (the transform is pure; its only input is `read`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ARTEFACTS, PLACES, vendoredEngine } from './cdoc-engine-vendor.mjs';

const COMMIT = 'a'.repeat(40);
const sha = (s) => createHash('sha256').update(Buffer.from(s)).digest('hex');
const glueOf = (name) => `init(new URL('cdoc_wasm_${name}_bg.wasm', import.meta.url));`;

/** A build of COMMIT and its source tree, with `change` applied to the build's PROVENANCE. */
function tree(change = (p) => p) {
  const built = {};
  const artefacts = {};
  for (const name of ARTEFACTS) {
    built[`cdoc_wasm_${name}_bg.wasm`] = `wasm ${name}`;
    built[`cdoc_wasm_${name}.js`] = glueOf(name);
    built[`cdoc_wasm_${name}.d.ts`] = `dts ${name}`;
    artefacts[name] = { wasm_sha256: sha(`wasm ${name}`), glue_sha256: sha(glueOf(name)), dts_sha256: sha(`dts ${name}`) };
  }
  built['PROVENANCE.json'] = JSON.stringify(change({
    citadel_docs_commit: COMMIT, clean: true, rustc: 'rustc 1.99.0', wasm_bindgen_version: '0.2.129',
    wasm_opt_version: '123', remapped_to: ['/citadel-docs'], artefacts,
  }));
  const files = {
    built,
    'crates/cdoc-para/patterns': {
      'manifest.json': JSON.stringify({ source: 'tex-hyphen', patterns: [{ tag: 'en-us', file: 'hyph-en-us.tex', license: 'MIT', sha256: sha('en'), extra: 1 }] }),
      'hyph-en-us.tex': 'en',
    },
    fonts: {
      'manifest.json': JSON.stringify({ license: 'OFL-1.1', licenseFile: 'OFL.txt', copyright: 'c', fallback: 'Carlito', aliases: {}, faces: [{ file: 'R.ttf', family: 'Carlito', bold: false, italic: false, sha256: sha('R') }], testFixtures: [] }),
      'R.ttf': 'R',
      'OFL.txt': 'licence',
    },
  };
  return (dir, file) => {
    const bytes = files[dir]?.[file];
    if (bytes === undefined) throw new Error(`no ${dir}/${file}`);
    return Buffer.from(bytes);
  };
}

test('vendors both artefacts, each glue pinned to its served binary URL', () => {
  const { files, provenance } = vendoredEngine({ read: tree(), commit: COMMIT });
  for (const name of ARTEFACTS) {
    assert.equal(files[PLACES.glue(name)].toString(), `init("/cdoc/cdoc_wasm_${name}_bg.wasm");`);
    assert.equal(files[PLACES.wasm(name)].toString(), `wasm ${name}`);
    assert.equal(provenance.artefacts[name].glue_sha256, sha(`init("/cdoc/cdoc_wasm_${name}_bg.wasm");`));
  }
  assert.equal(provenance.citadel_docs_commit, COMMIT);
  assert.equal(provenance.rustc, 'rustc 1.99.0');
  assert.deepEqual(JSON.parse(files[PLACES.provenance].toString()), provenance);
});

test('vendors the served faces, their licence and the patterns, with typed manifests', () => {
  const { files } = vendoredEngine({ read: tree(), commit: COMMIT });
  assert.equal(files[PLACES.font('R.ttf')].toString(), 'R');
  assert.equal(files[PLACES.font('OFL.txt')].toString(), 'licence');
  assert.equal(files[PLACES.pattern('hyph-en-us.tex')].toString(), 'en');
  const patterns = files[PLACES.patternManifest].toString();
  assert.match(patterns, /export const PATTERN_MANIFEST: PatternManifest = /);
  assert.doesNotMatch(patterns, /extra/);
});

test('refuses a build of another commit', () => {
  assert.throws(() => vendoredEngine({ read: tree(), commit: 'b'.repeat(40) }), /not b{40}/);
});

test('refuses a build of a checkout with uncommitted changes', () => {
  assert.throws(() => vendoredEngine({ read: tree((p) => ({ ...p, clean: false })), commit: COMMIT }), /uncommitted/);
});

test("refuses a build whose files are not the ones its PROVENANCE records", () => {
  const read = tree((p) => ({ ...p, artefacts: { ...p.artefacts, editor: { ...p.artefacts.editor, wasm_sha256: sha('other') } } }));
  assert.throws(() => vendoredEngine({ read, commit: COMMIT }), /editor files are not/);
});

test('refuses a pattern file its manifest does not pin', () => {
  const base = tree();
  const read = (dir, file) => (file === 'hyph-en-us.tex' ? Buffer.from('changed') : base(dir, file));
  assert.throws(() => vendoredEngine({ read, commit: COMMIT }), /is not the manifest's/);
});

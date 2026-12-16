import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standaloneManifest } from './export-manifest.mjs';

test('a path that leaves the folder is dropped and its version stays', () => {
  const text = '[dependencies]\nio = { path = "../../sdk/io", version = "0.14", default-features = false }\nlog = "1"\n';
  assert.equal(standaloneManifest(text, 'crate/Cargo.toml'),
    '[dependencies]\nio = { version = "0.14", default-features = false }\nlog = "1"\n');
  assert.equal(standaloneManifest('io = { version = "1", path = "../sdk/io" }\n', 'Cargo.toml'), 'io = { version = "1" }\n');
});

test('a path inside the folder, and one in a comment, are untouched', () => {
  const text = 'io = { path = "../io", version = "0.14" }\n# was { path = "../../x" }\n[[bench]]\npath = "benches/a.rs"\n';
  assert.equal(standaloneManifest(text, 'crates/net/Cargo.toml'), text);
});

test('without a version the upstream repository could not build it, so it is refused', () => {
  assert.throws(() => standaloneManifest('io = { path = "../sdk/io" }\n', 'Cargo.toml'), /Cargo\.toml:1.*version/);
});

test('a table-form path that leaves the folder is refused, not missed', () => {
  assert.throws(() => standaloneManifest('[dependencies.io]\npath = "../sdk/io"\nversion = "1"\n', 'Cargo.toml'), /Cargo\.toml:2.*one line/);
});

test('a workspace = ".." that stays inside the folder is not a dependency path', () => {
  const text = '[package]\nworkspace = ".."\n';
  assert.equal(standaloneManifest(text, 'sdk/Cargo.toml'), text);
});

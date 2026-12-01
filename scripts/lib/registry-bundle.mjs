/**
 * The App Registry bundle of a first-party app (citadel-app-registry's publish workflow reads it):
 * a .tar.gz of manifest.json, app.mldsa.sig and files/, signed by apps/first-party/signer exactly
 * as provisioning's releases are (sign-first-party-apps.mjs), so the registry's author key for a
 * first-party app is the first-party key.
 *
 * Only a format 1 release for now: its one file is the module the signer checked against the
 * manifest (files/module.wasm).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ciSeedHex, keyProblem, kernelKeyLists, MODULE_FILE, seedFor, SEED_ENV } from './sign-first-party-apps.mjs';

/** The apps released through the App Registry, and where each one's module is committed. */
export const REGISTRY_APPS = {
  'synchronized-work': 'apps/first-party/synchronized-work/wasm/synchronized-work.wasm',
  'compute-pool': 'apps/first-party/compute-pool/wasm/compute-pool.wasm',
};

/** The bundle's file name and the tag its release goes out under, from the signed manifest. */
export function bundleNames(manifest) {
  return { file: `${manifest.id}-${manifest.version}.tar.gz`, tag: `registry/${manifest.id}-v${manifest.version}` };
}

/** Why a signed app dir cannot be bundled, or null. */
export function bundleProblem(app, manifest, hasModule) {
  if (manifest.format !== 1) return `${app}: only a format 1 release is bundled, not format ${manifest.format}`;
  if (!hasModule) return `${app}: the signer wrote no ${MODULE_FILE}`;
  return null;
}

function run(command, args, env) {
  const r = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${command} exited ${r.status ?? r.signal}`);
}

/** Signs `app` in `mode` and writes its bundle into `out`; returns its path and names. */
export function buildBundle(root, app, out, mode) {
  const module = REGISTRY_APPS[app];
  if (module === undefined) throw new Error(`${app} is not released through the registry (${Object.keys(REGISTRY_APPS).join(', ')})`);
  const { seed, problem } = seedFor(mode, process.env[SEED_ENV], ciSeedHex(root));
  if (problem !== undefined) throw new Error(problem);
  const pin = /^channel = "([^"]+)"$/m.exec(readFileSync(join(root, 'apps/first-party/compute-pool/rust-toolchain.toml'), 'utf8'))?.[1];
  if (!pin) throw new Error('apps/first-party/compute-pool/rust-toolchain.toml names no channel');
  const signed = join(out, 'signed');
  rmSync(signed, { recursive: true, force: true });
  run('cargo', [`+${pin}`, 'run', '--quiet', '--locked', '--release', '--manifest-path', join(root, 'apps/first-party/signer/Cargo.toml'),
    '--', join(root, 'apps/first-party', app), signed, join(root, module)], { [SEED_ENV]: seed });
  const manifest = JSON.parse(readFileSync(join(signed, 'manifest.json'), 'utf8'));
  const problems = [keyProblem(app, manifest.publisher.mldsa65_public_key, kernelKeyLists(root), mode),
    bundleProblem(app, manifest, existsSync(join(signed, MODULE_FILE)))].filter((p) => p !== null);
  if (problems.length > 0) throw new Error(problems.join('\n'));

  const staging = join(out, 'bundle');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, 'files'), { recursive: true });
  copyFileSync(join(signed, 'manifest.json'), join(staging, 'manifest.json'));
  copyFileSync(join(signed, 'app.mldsa.sig'), join(staging, 'app.mldsa.sig'));
  copyFileSync(join(signed, MODULE_FILE), join(staging, 'files', MODULE_FILE));
  const names = bundleNames(manifest);
  const path = join(out, names.file);
  // Deterministic: sorted names, no owners, no times, gzip without a name or time.
  run('sh', ['-c', 'tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$1" -cf - manifest.json app.mldsa.sig files | gzip -n > "$2"', 'sh', staging, path]);
  return { path, ...names };
}

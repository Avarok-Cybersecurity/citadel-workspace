#!/usr/bin/env node
/**
 *   node scripts/registry-bundle.mjs <app> <out dir> --deploy | --throwaway-key
 *
 * Signs a first-party app and writes its App Registry bundle (lib/registry-bundle.mjs) into
 * <out dir>, then prints the bundle's path, SHA-256 and release tag. The seed is
 * CITADEL_APP_SIGNING_SEED_HEX: --deploy requires the first-party key; --throwaway-key requires a
 * key that is not first-party (PR CI proving the path).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from './lib/registry-bundle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [app, out] = process.argv.slice(2);
const deploy = process.argv.includes('--deploy');
const throwaway = process.argv.includes('--throwaway-key');
if (!app || !out || deploy === throwaway) {
  console.error('usage: registry-bundle.mjs <app> <out dir> --deploy | --throwaway-key');
  process.exit(2);
}
try {
  const bundle = buildBundle(ROOT, app, out, deploy ? 'deploy' : 'throwaway');
  const sha256 = createHash('sha256').update(readFileSync(bundle.path)).digest('hex');
  console.log(JSON.stringify({ path: bundle.path, file: bundle.file, tag: bundle.tag, sha256 }));
} catch (error) {
  console.error(`registry-bundle: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

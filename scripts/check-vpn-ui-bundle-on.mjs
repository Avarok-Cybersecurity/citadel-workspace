#!/usr/bin/env node
/**
 * The UI built with the VPN flag on holds the VPN section (docs/plans/vpn/09-build-flag.md §9.4).
 *
 *   node scripts/check-vpn-ui-bundle-on.mjs
 *
 * Once a source under citadel-workspaces/src names the section's marker (src/build/vpn-flag.mjs
 * VPN_UI_MARKER), builds the UI with CITADEL_VPN=1 into a temporary directory and requires the
 * marker in some chunk (check-vpn-ui-bundle.mjs). Before the section exists nothing could hold it,
 * and this says so in a notice. Run after a production build, which generates the WASM glue the
 * build imports.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_FILE, scan, sectionFiles, walk } from './check-vpn-ui-bundle.mjs';
import { VPN_FLAG_ENV, VPN_UI_MARKER } from '../citadel-workspaces/src/build/vpn-flag.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..', 'citadel-workspaces');
const named = sectionFiles(walk(join(UI, 'src')).filter((f) => SOURCE_FILE.test(f)).map((file) => ({ file, text: readFileSync(file, 'utf8') })));
if (named.length === 0) {
  console.log(`::notice::no source names ${VPN_UI_MARKER} yet: the VPN section does not exist, so a build with ${VPN_FLAG_ENV}=1 is not checked`);
  process.exit(0);
}
console.log(`the VPN section's marker is named in ${named.join(', ')}`);
const out = mkdtempSync(join(tmpdir(), 'vpn-ui-'));
try {
  const built = spawnSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir'], { cwd: UI, stdio: 'inherit', env: { ...process.env, [VPN_FLAG_ENV]: '1' } });
  if (built.status !== 0) process.exit(built.status ?? 1);
  scan(out, '1');
} finally {
  rmSync(out, { recursive: true, force: true });
}

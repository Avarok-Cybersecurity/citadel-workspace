#!/usr/bin/env node
/**
 * The UI half of the `vpn` build flag (docs/plans/vpn/09-build-flag.md §9.3, §9.4).
 *
 *   node scripts/check-vpn-ui-bundle.mjs <dist>       the bundle holds the VPN section's marker
 *                                                     if CITADEL_VPN turned the flag on, and no
 *                                                     VPN marker at all if not

 * Run it with the CITADEL_VPN the bundle was built with: the flag and the marker come from
 * citadel-workspaces/src/build/vpn-flag.mjs, the scan from citadel-protocol/ci/vpn-build-flag-core.mjs.
 * A build with the flag on is checked by check-vpn-ui-bundle-on.mjs, once the section exists.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProblems } from '../citadel-protocol/ci/vpn-build-flag-core.mjs';
import { VPN_FLAG_ENV, VPN_UI_MARKER, vpnFlag } from '../citadel-workspaces/src/build/vpn-flag.mjs';

export const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs)$/;

/** The files ([{file, text}]) that name the section's marker, by value or by its constant. */
export function sectionFiles(files) {
  return files.filter(({ text }) => text.includes(VPN_UI_MARKER) || /\bVPN_UI_MARKER\b/.test(text)).map(({ file }) => file);
}

export const walk = (path) => (statSync(path).isDirectory() ? readdirSync(path).flatMap((n) => walk(join(path, n))) : [path]);

/** Exits 1 naming each problem if `dist` does not hold what a build with this flag value must. */
export function scan(dist, flagValue) {
  const expect = vpnFlag(flagValue) ? 'present' : 'absent';
  const files = walk(dist).map((file) => ({ file, bytes: readFileSync(file) }));
  const problems = scanProblems({ files, kind: 'any', expect, marker: VPN_UI_MARKER });
  problems.forEach((p) => console.error(`::error::${p}`));
  if (problems.length > 0) process.exit(1);
  console.log(`check-vpn-ui-bundle: ${files.length} files, ${VPN_FLAG_ENV}=${flagValue ?? ''}, the VPN section's marker ${expect}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [arg, ...rest] = process.argv.slice(2);
  if (arg === undefined || rest.length > 0) {
    console.error('usage: check-vpn-ui-bundle.mjs <dist>');
    process.exit(2);
  }
  scan(arg, process.env[VPN_FLAG_ENV]);
}

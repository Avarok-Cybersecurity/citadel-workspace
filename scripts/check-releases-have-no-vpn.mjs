#!/usr/bin/env node
/**
 * No workflow or action but the preview builds an agent, a package or a page with the VPN in it,
 * and the preview publishes nothing: the released build keeps the VPN off until its owner releases
 * it. Pure rules: scripts/lib/releases-have-no-vpn.mjs.
 *
 * Usage: node scripts/check-releases-have-no-vpn.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREVIEW, vpnReleaseFindings } from './lib/releases-have-no-vpn.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = ['.github/workflows', '.github/actions'].flatMap((dir) =>
  readdirSync(join(ROOT, dir), { recursive: true }).map(String).filter((f) => /\.ya?ml$/.test(f)).map((f) => `${dir}/${f}`));
const findings = vpnReleaseFindings(files.map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') })));
for (const finding of findings) console.error(`::error::${finding}`);
if (findings.length === 0) console.log(`check-releases-have-no-vpn: ${files.length} files; only ${PREVIEW} turns the VPN on, and it publishes nothing`);
process.exit(findings.length > 0 ? 1 : 0);

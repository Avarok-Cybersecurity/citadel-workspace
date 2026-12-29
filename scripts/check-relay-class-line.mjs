#!/usr/bin/env node
/**
 * Cloudflare's TURN ranks at or above the third-party line, and every relay of ours below it
 * (docs/plans/vpn/08-relay-and-paths.md §8.3, 11-security.md threat 22). "Ours" is read from a
 * relay's rank, so VPN traffic stays off Cloudflare's relay only while these numbers agree.
 *
 * Pure rules: scripts/lib/relay-class-line.mjs. Control: give CLOUDFLARE_IDENTITY priority 9 and
 * this fails.
 *
 * Usage: node scripts/check-relay-class-line.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lineFindings, rustLine } from './lib/relay-class-line.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RANKING = 'citadel-protocol/citadel_types/src/proto/path_ranking.rs';
const CLOUDFLARE = 'deploy/tenant-worker/control/turn/cloudflare.mjs';
const INVENTORY = 'deploy/turn/inventory.json';

const line = rustLine(readFileSync(join(ROOT, RANKING), 'utf8'));
const { CLOUDFLARE_IDENTITY } = await import(pathToFileURL(join(ROOT, CLOUDFLARE)).href);
const inventory = JSON.parse(readFileSync(join(ROOT, INVENTORY), 'utf8'));
const ours = (inventory.servers ?? []).map((s) => ({ id: s.id, priority: s.priority }));
const findings = lineFindings({ line, cloudflare: CLOUDFLARE_IDENTITY?.priority, ours });
if (findings.length > 0) {
  for (const finding of findings) console.error(`::error::${finding} (${RANKING}, ${CLOUDFLARE}, ${INVENTORY})`);
  process.exit(1);
}
console.log(`check-relay-class-line: Cloudflare ranks ${CLOUDFLARE_IDENTITY.priority}, at or above the line ${line}; ${ours.length} relays of ours rank below it.`);

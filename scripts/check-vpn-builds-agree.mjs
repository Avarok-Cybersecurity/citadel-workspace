#!/usr/bin/env node
/**
 * The three builds agree on `vpn`: where the shipped agent's release build turns it on, the hosted
 * server's and the server image's do too. A server built without it tells its clients VPN may ride
 * no path (citadel_proto's ServerVpnPolicy), so their tunnels fail with UdpVpnPathDenied. Servers
 * with it and an agent without it is allowed: that is how it is rolled out.
 *
 * Pure rules: scripts/lib/vpn-builds-agree.mjs.
 *
 * Usage: node scripts/check-vpn-builds-agree.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agreementFindings, vpnOf } from './lib/vpn-builds-agree.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = ([file, what]) => ({ file, builds: vpnOf({ text: readFileSync(join(ROOT, file), 'utf8'), what, file }) });

const agents = [
  ['scripts/build-agent-unix.sh', 'citadel-workspace-internal-service'],
  ['scripts/build-agent-windows.ps1', 'citadel-workspace-internal-service'],
].map(read);
const servers = [
  ['deploy/tenant-worker/build.sh', 'server-wasm'],
  ['docker/workspace-server/Dockerfile', 'citadel-workspace-server-kernel'],
].map(read);

for (const { file, builds } of [...agents, ...servers]) console.log(`${file}: vpn ${builds.map((b) => (b ? 'on' : 'off')).join(', ')}`);
const findings = agreementFindings({ agents, servers });
for (const finding of findings) console.error(`::error::${finding}`);
process.exit(findings.length > 0 ? 1 : 0);

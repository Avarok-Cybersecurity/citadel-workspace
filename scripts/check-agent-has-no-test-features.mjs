#!/usr/bin/env node
/**
 * The agent about to be built carries no feature that is a test's alone: cargo's own answer for this
 * target and these features. `test-seams` names another VPN helper and leaves the agent's own
 * connections inside its tunnel. Asked by the scripts that build the shipped agent.
 *
 * Usage: node scripts/check-agent-has-no-test-features.mjs <target> <features, comma-separated>
 */
import { execFileSync } from 'node:child_process';
import { testFeatureFindings } from './lib/agent-test-features.mjs';

const [target, features] = process.argv.slice(2);
if (!target || !features) {
  console.error('usage: check-agent-has-no-test-features.mjs <target> <features>');
  process.exit(2);
}
const tree = execFileSync('cargo', ['tree', '--locked', '-p', 'citadel-workspace-internal-service', '--target', target, '--features', features,
  '-e', 'normal,build', '--prefix', 'none', '-f', '{p} [{f}]'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
const findings = testFeatureFindings(tree);
for (const finding of findings) console.error(`::error::the agent for ${target}: ${finding}`);
if (findings.length === 0) console.log(`check-agent-has-no-test-features: ${tree.split('\n').length} lines of cargo's list for ${target}; none has a test's feature`);
process.exit(findings.length > 0 ? 1 : 0);

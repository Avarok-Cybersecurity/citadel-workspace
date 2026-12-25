/**
 * What the staging deploy promises, and what it must not change about production's:
 *
 *   deploy-staging.yml  dispatched with a ref: by Deploy's last job once production deployed and
 *                       verified (the same commit), or by hand; its own concurrency group and
 *                       environment; the shared deploy action with deployment: staging; no Stripe
 *                       secret; no agent release
 *   deploy.yml          still production's: its group, environment, deployment: production, and
 *                       its Stripe audit key
 *   tenant-worker-deploy  passes --env from its required input, and a Stripe key only to production
 *
 * Read as text, comment lines removed, so a promise written in prose cannot satisfy a check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedTitle } from './dispatch-decision.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const code = (path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

const STAGING = '.github/workflows/deploy-staging.yml';
const PRODUCTION = '.github/workflows/deploy.yml';
const ACTION = '.github/actions/tenant-worker-deploy/action.yml';

test('deploy-staging starts only when dispatched, with a ref, and its run is found by that ref', () => {
  const s = code(STAGING);
  const on = /\non:\n([\s\S]*?)\n\S/.exec(s)[1];
  // workflow_run never fired: Deploy is itself dispatched, and GitHub starts no workflow_run from a
  // run the workflow token started. Deploy dispatches staging instead (next test).
  assert.deepEqual([...on.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]), ['workflow_dispatch']);
  assert.match(on, /\n {6}ref:\n[^\n]*\n {8}required: true\n {8}type: string/);
  assert.doesNotMatch(s, /workflow_run/);
  assert.equal(expectedTitle(readFileSync(join(ROOT, STAGING), 'utf8'), { ref: 'a'.repeat(40) }), `Deploy staging ${'a'.repeat(40)}`);
});

test('Deploy dispatches staging last, only once production deployed and verified, with the workflow token alone', () => {
  const s = code(PRODUCTION);
  const job = /\n {2}staging:\n((?: {4}.*\n|\n)+?)(?=\n {2}\S|$)/.exec(`${s}\n`)?.[1];
  assert.ok(job, 'deploy.yml has a staging job');
  assert.match(job, /needs: \[plan, deploy, verify\]/);
  assert.match(job, /if: always\(\) && needs\.deploy\.result == 'success' && needs\.verify\.result == 'success'/);
  assert.match(job, /permissions:\n {6}actions: write[^\n]*\n {6}contents: read[^\n]*\n(?! {6}\S)/);
  assert.doesNotMatch(job, /secrets\.|environment:|secrets: inherit/);
  assert.match(job, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(job, /node scripts\/dispatch-workflow\.mjs --repo "\$GITHUB_REPOSITORY" --workflow deploy-staging\.yml --ref master \\\n\s+--since "\$SINCE" --input ref="\$SHA"/);
  assert.match(job, /SHA: \$\{\{ needs\.plan\.outputs\.sha \}\}/);
});

test('deploy-staging has its own group and environment and deploys staging, never production', () => {
  const s = code(STAGING);
  assert.match(s, /\nconcurrency:\n {2}group: deploy-staging\n {2}cancel-in-progress: false\n/);
  assert.match(s, /\n {4}environment: staging\n/);
  assert.match(s, /uses: \.\/\.github\/actions\/tenant-worker-deploy\n {8}with:\n {10}deployment: staging\n {10}mode: deploy\n/);
  assert.doesNotMatch(s, /deployment: production|environment: production|group: deploy-production|deploy\.sh/);
});

test('deploy-staging reads no Stripe secret and releases no agent', () => {
  const s = code(STAGING);
  assert.doesNotMatch(s, /secrets\.STRIPE|release-agent|agent-release-state|secrets: inherit|contents: write/);
  assert.match(s, /stripe-key: ''\n/);
});

test('production deploys as before, through the same action, as production', () => {
  const s = code(PRODUCTION);
  assert.match(s, /\nconcurrency:\n {2}group: deploy-production\n {2}cancel-in-progress: false\n/);
  const uses = [...s.matchAll(/uses: \.\/\.github\/actions\/tenant-worker-deploy\n {8}with:\n {10}deployment: (\w+)\n/g)].map((m) => m[1]);
  assert.deepEqual(uses, ['production', 'production']);
  assert.equal((s.match(/stripe-key: \$\{\{ secrets\.STRIPE_TEST_RESTRICTED_KEY \}\}/g) ?? []).length, 2);
});

test('the action passes --env from a required input and a Stripe key to production only', () => {
  const s = code(ACTION);
  assert.match(s, /\n {2}deployment:\n[^\n]*\n {4}required: true\n/);
  assert.doesNotMatch(/\n {2}deployment:\n((?: {4}.*\n)+)/.exec(s)[1], /default:/);
  assert.match(s, /production\|staging\) ;;/);
  assert.match(s, /deploy\/tenant-worker\/deploy\.sh --env "\$DEPLOYMENT" \$flag/);
  assert.match(s, /if \[ "\$DEPLOYMENT" = production \]; then\n[\s\S]*?stripe=\(CITADEL_STRIPE_KEY_FILE=/);
  assert.match(s, /\[ -z "\$STRIPE_KEY" \] \|\| \{ echo "::error::a Stripe key was passed/);
});

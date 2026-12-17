/**
 * What the staging deploy promises, and what it must not change about production's:
 *
 *   deploy-staging.yml  after each successful production Deploy (the same commit) or by hand with
 *                       a ref; its own concurrency group and environment; the shared deploy action
 *                       with deployment: staging; no Stripe secret; no agent release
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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const code = (path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

const STAGING = '.github/workflows/deploy-staging.yml';
const PRODUCTION = '.github/workflows/deploy.yml';
const ACTION = '.github/actions/tenant-worker-deploy/action.yml';

test('deploy-staging starts after a successful production Deploy on master, or by hand with a ref', () => {
  const s = code(STAGING);
  const on = /\non:\n([\s\S]*?)\n\S/.exec(s)[1];
  assert.deepEqual([...on.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]), ['workflow_dispatch', 'workflow_run']);
  assert.match(on, /\n {6}ref:\n[^\n]*\n {8}required: true\n {8}type: string/);
  assert.match(on, /workflow_run:\n {4}workflows: \[Deploy\]\n {4}types: \[completed\]\n {4}branches: \[master\]/);
  assert.match(s, /if: github\.event_name == 'workflow_dispatch' \|\| github\.event\.workflow_run\.conclusion == 'success'/);
  // The production run's title is deploy.yml's run-name, which names the commit it deployed.
  assert.match(code(PRODUCTION), /\nrun-name: Deploy \$\{\{ inputs\.sha \|\| github\.sha \}\}\n/);
  assert.match(s, /ref="\$\{PRODUCTION_TITLE#Deploy \}"\n\s+\[\[ "\$ref" =~ \^\[0-9a-f\]\{40\}\$ \]\]/);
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

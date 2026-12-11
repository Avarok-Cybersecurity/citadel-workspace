#!/usr/bin/env node
/**
 * Can strangers actually use this? Drives N real browsers through the whole
 * social path against a REAL deployment: create an account on the server,
 * request a peer, see the request, accept it, and talk both ways.
 *
 *   node scripts/check-two-users-can-talk.mjs --origin https://work.avarok.net \
 *                                             --server citadel.avarok.net:12400 [--users 3]
 *
 * NOT a gate, and deliberately not named `check-*` -- it needs a live Citadel server and a local agent, it
 * creates real accounts on that server, and the integration suite already cannot run twice at once against
 * a shared backend. Naming it `check-*` would have put it in docs/GATES.md and in
 * check-every-gate-is-invoked's census, where the only way to satisfy the rule is an entry on a skip list
 * -- a gate counted as enforced because it was excused. This is an operator's proof, run by hand before
 * telling somebody the deployment is ready; scripts/smoke-agent.sh has exactly that standing for the
 * released agent.
 *
 * EVERY ASSERTION LOOKS AT A RENDERED HANDLE, never at page text. The probe
 * this replaces asked
 *
 *     /pending|request|accept/i.test(document.body.innerText)
 *
 * and reported that the recipient never saw the request. The recipient's UI announces it with
 * `pending-requests-badge`, whose entire text is `1`. A numeric badge contains none of those words, so
 * that check returned false against a working UI on every build it was ever run on, and sent a day of
 * debugging into the receiving path looking for a defect that was not there. An assertion whose negative
 * result is unconditional is worse than none.
 */
import { chromium } from 'playwright';
import { watchCspViolations } from './lib/hostname-costs-no-violation.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};

const ORIGIN = arg('origin');
const SERVER = arg('server');
const USERS = Number(arg('users', '3'));
// Only needed when pointing at a locally-served bundle under a fake hostname.
const RESOLVER = process.env.HOST_RESOLVER_RULES;

if (!ORIGIN || !SERVER) {
  console.error('usage: check-two-users-can-talk.mjs --origin <url> --server <host:port> [--users N]');
  console.error('Both are required: guessing which deployment to create accounts on is not a default this may have.');
  process.exit(2);
}
if (!Number.isInteger(USERS) || USERS < 2) {
  console.error(`--users must be an integer >= 2 (got ${arg('users', '3')})`);
  process.exit(2);
}

const PASSWORD = 'Test12345!aA';
const steps = [];
const record = (name, ok, detail = '') => {
  steps.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

/**
 * Create an account and land in the workspace. Resolves false on timeout.
 *
 * `branch` picks which onboarding door to walk. The first user takes the
 * ADMINISTRATOR branch and the rest take MEMBER, so a single run exercises both
 * against a real deployment at no extra cost. Until now every live proof took
 * the member door, and the administrator door was walked only against a locally
 * built image by check-production-image.mjs -- which is a different artefact
 * from the one people are handed.
 */
async function join(page, user, branch) {
  await page.goto(ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(9_000);
  await page.getByTestId('create-account-button').first().click();
  await page.waitForTimeout(2_500);
  // Onboarding is production-only, so this step is present in the deployed
  // build and absent on a dev server. Both are legitimate targets here.
  const intent = page.getByTestId(`onboarding-intent-${branch}`);
  if (await intent.count()) { await intent.first().click(); await page.waitForTimeout(2_500); }
  const dlg = page.locator('[role="dialog"]');
  await dlg.locator('#serverAddress').fill(SERVER);
  await dlg.getByRole('button', { name: /next/i }).first().click();
  await page.waitForTimeout(2_500);
  await dlg.getByRole('button', { name: /next|continue/i }).first().click();
  await page.waitForTimeout(2_500);
  await dlg.locator('#fullName').fill(user);
  await dlg.locator('#username').fill(user);
  await dlg.locator('#password').fill(PASSWORD);
  await dlg.locator('#confirmPassword').fill(PASSWORD);
  await dlg.getByTestId('join-submit').click();
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(2_500);
    if (page.url().includes('/workspace')) return true;
  }
  return false;
}

const launchArgs = RESOLVER ? [`--host-resolver-rules=${RESOLVER}`] : [];
const browser = await chromium.launch({ args: launchArgs });

// PRECONDITION: the origin must send a Content-Security-Policy.
//
// Not a formality. For months the local harness was `npx serve dist`, which sends no CSP at all, while
// production sends `connect-src 'self' wss://...`. Every local run therefore happened under a strictly more
// permissive policy than real users get, and a build that fetched `https://dns.google/resolve` to turn the
// typed hostname into an IP passed here every single time while being refused in production -- where it
// left every new user waiting thirty seconds for "Registration timed out". Twenty-one green steps meant
// exactly as much as they could mean, which was less than they appeared to.
//
// So this refuses to run rather than produce a pass that cannot see that class of defect. Exit 2 (a
// precondition, not a failure) mirrors the agent-reachable check in prove-mistakes-are-explained.mjs.
// scripts/lib/serve-like-production.mjs serves a built dist/ with the real policy, read out of the nginx
// template.
{
  const probeContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const probe = await probeContext.newPage();
  const response = await probe.goto(ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const policy = response?.headers()['content-security-policy'];
  await probeContext.close();
  if (!policy) {
    console.error(
      `\n  ${ORIGIN} sends no Content-Security-Policy.\n\n` +
      `  Production does, so a pass here could not detect a request the policy\n` +
      `  forbids -- which is exactly how work.avarok.net shipped a registration\n` +
      `  path that no new user could complete. Serve the bundle with\n` +
      `  scripts/lib/serve-like-production.mjs, which applies the real policy.\n`,
    );
    await browser.close();
    process.exit(2);
  }
  console.log(`  policy in force: ${policy.slice(0, 96)}…\n`);
}

const stamp = Date.now();
const people = [];
for (let i = 0; i < USERS; i++) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1600, height: 1000 });
  // Watch what the browser REFUSES, for the whole run. The deployment shipped a build that resolved the
  // server hostname with `fetch('https://dns.google/…')` under a policy of `connect-src 'self'
  // wss://local.<domain>:12345`, so every new user waited 30s for "Registration timed out" and no local
  // proof could see it -- the local harness serves with no CSP at all. The refusal happens at submit, not at
  // the address step, so only a run that registers for real observes it. This one does.
  const violations = await watchCspViolations(context, page);
  people.push({ name: `u${i + 1}x${stamp}`, page, violations });
}

for (const [index, person] of people.entries()) {
  // First user: the administrator door. Everyone after: the member door.
  const branch = index === 0 ? 'admin' : 'member';
  person.branch = branch;
  record(`${person.name} creates an account via the ${branch} door`,
    await join(person.page, person.name, branch));
  // An administrator is deliberately NOT excused the workspace-initialisation
  // prompt -- that is the difference the branches carry. If it appears, put it
  // away so it cannot block the peering steps below; its content is asserted by
  // check-production-image.mjs, not here.
  await person.page.keyboard.press('Escape').catch(() => {});
}
await people[0].page.waitForTimeout(9_000);

/** `from` asks `to` to connect; `to` accepts. */
async function connect(from, to) {
  await from.page.getByRole('button', { name: /find people already in this workspace/i })
    .first().click({ force: true });
  await from.page.waitForTimeout(8_000);
  const row = from.page.locator('[role="dialog"] div.justify-between').filter({ hasText: to.name });
  await row.getByTestId('peer-connect').first().click({ force: true });
  await from.page.keyboard.press('Escape').catch(() => {});

  const badge = to.page.getByTestId('pending-requests-badge');
  await badge.waitFor({ state: 'visible', timeout: 90_000 });
  record(`${to.name} is shown ${from.name}'s request`, true, `badge reads "${(await badge.textContent() || '').trim()}"`);

  await badge.click();
  await to.page.getByTestId('peer-accept').first().click({ timeout: 30_000 });
  // The badge clearing is the observable consequence of the accept. Asserting
  // the modal closed would also pass if the accept silently failed and the
  // dialog were dismissed.
  await badge.waitFor({ state: 'hidden', timeout: 60_000 });
  await to.page.keyboard.press('Escape').catch(() => {});
  record(`${to.name} accepts ${from.name}`, true);
}

/** A person's row, found as integration-tests' lib/p2p/peer-row.ts finds it: past the sidebar's five, in "View all". */
async function rowOf(page, username, contact) {
  const row = page.locator(`[data-peer-cid][data-peer-username=${JSON.stringify(username)}]${contact ? '[data-contact="true"]' : ''}`);
  if (!(await row.count()) && (await page.getByTestId('members-view-all').count())) await page.getByTestId('members-view-all').first().click();
  return row;
}
/** `from` sends to `to`, and `to` must render it. */
async function say(from, to, text) {
  await (await rowOf(from.page, to.name, false)).first().click();
  await from.page.waitForTimeout(4_000);
  const input = from.page.getByTestId('p2p-message-input');
  await input.waitFor({ state: 'visible', timeout: 30_000 });
  await input.fill(text);
  await input.press('Enter');

  await (await rowOf(to.page, from.name, false)).first().click().catch(() => {});
  for (let i = 0; i < 24; i++) {
    await to.page.waitForTimeout(2_500);
    if (await to.page.getByText(text, { exact: false }).count()) {
      record(`${to.name} receives from ${from.name}`, true, text);
      return;
    }
  }
  record(`${to.name} receives from ${from.name}`, false, `never rendered "${text}"`);
}

// Every pair, both directions.
try {
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i], b = people[j];
      await connect(a, b);
      await a.page.waitForTimeout(15_000);
      for (const [p, q] of [[a, b], [b, a]]) {
        record(`${p.name} lists ${q.name}`, (await (await rowOf(p.page, q.name, true)).count()) > 0);
        if (await p.page.getByTestId('node-members-dialog').count()) await p.page.keyboard.press('Escape');
      }
      await say(a, b, `hello-${a.name}-to-${b.name}-${stamp}`);
      await say(b, a, `hello-${b.name}-to-${a.name}-${stamp}`);
    }
  }
} catch (error) {
  record('the run completed', false, String(error).split('\n')[0]);
}

// The app must not make a request its own policy forbids. Violations whose
// blocked URL the app does not serve are reported but not failed: the Cloudflare
// beacon is injected by the CDN in front of the site, so it is the operator's to
// remove and not a property of this build. It is PRINTED rather than silently
// filtered, because a suppressed observation is one nobody ever acts on.
const CDN_INJECTED = /static\.cloudflareinsights\.com/;
const raised = people.flatMap((p) => p.violations().map(
  (d) => `${d.violatedDirective}:${(d.blockedURL ?? '').slice(0, 70)}`));
const ours = raised.filter((v) => !CDN_INJECTED.test(v));
record('the app makes no request its own policy forbids', ours.length === 0, ours.join(', '));
for (const v of raised.filter((v) => CDN_INJECTED.test(v))) {
  console.log(`  note: CDN-injected resource refused by the site's own CSP — ${v}`);
}

await browser.close();

const passed = steps.filter((s) => s.ok).length;
console.log(`\n${passed}/${steps.length} steps passed against ${ORIGIN} (server ${SERVER}, ${USERS} users)`);
for (const s of steps.filter((s) => !s.ok)) console.log(`  FAILED: ${s.name} — ${s.detail}`);
process.exit(passed === steps.length ? 0 : 1);

#!/usr/bin/env node
/**
 * No agent test takes one more notification by its variant alone.
 *
 * Release #442's merge queue failed on a test whose sign-out helper ended on the first
 * `DisconnectNotification(_)`: the group owner's departure, not its own answer (the reason is
 * lib/variant-only-notification-waits.mjs). The fix corrected that one helper
 * (`is_sign_out_answer`, tests/common/src/group_rejoin.rs). Thirteen more uses of
 * `DisconnectNotification(_)` stand in the suite, two of them waits in helpers shared by tests
 * with peers, and fifteen uses take other notifications that way.
 *
 * The agent's tests are an input of the agent's version (scripts/agent-release-state.mjs), so
 * converting them belongs to a change that moves the agent's release line. Until then each file
 * is held to the count found on 2026-12-14: it may not exceed it, a new file has none, and a
 * count left too high fails as well, so each conversion is kept. NEVER names the variants that
 * may not be taken that way at all; `DisconnectNotification` joins it with the conversions.
 *
 * Usage: node scripts/check-test-waits-read-whose-notification.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { variantOnlyWaits, waitProblems } from './lib/variant-only-notification-waits.mjs';

const AGENT = join(dirname(fileURLToPath(import.meta.url)), '..', 'citadel-internal-service');
const NEVER = [];
/** Known on 2026-12-14, relative to citadel-internal-service/. Convert one, lower its count. */
const KNOWN = {
  'citadel-internal-service/tests/a_crossed_open_after_registering_keeps_its_channel.rs': 1,
  'citadel-internal-service/tests/a_group_passes_on_and_holds_mail.rs': 1,
  'citadel-internal-service/tests/a_handed_over_account_is_sealed_again_here.rs': 1,
  'citadel-internal-service/tests/a_key_protected_session_resumes_after_its_server_restarts.rs': 1,
  'citadel-internal-service/tests/a_large_file_kept_for_a_peer_opens_after_an_update.rs': 1,
  'citadel-internal-service/tests/a_peer_disconnect_reaches_both_sessions.rs': 2,
  'citadel-internal-service/tests/a_registration_never_overwrites_another_servers_account.rs': 1,
  'citadel-internal-service/tests/a_removed_account_is_gone_from_this_agent.rs': 1,
  'citadel-internal-service/tests/a_revfs_object_opens_after_an_agent_restart.rs': 1,
  'citadel-internal-service/tests/account_server_host.rs': 1,
  'citadel-internal-service/tests/common/src/group_rejoin.rs': 1,
  'citadel-internal-service/tests/common/src/pq_window.rs': 1,
  'citadel-internal-service/tests/common/src/pq_window_bridge.rs': 1,
  'citadel-internal-service/tests/connect_names_its_server.rs': 1,
  'citadel-internal-service/tests/every_account_signs_its_p2p_exchanges.rs': 1,
  'citadel-internal-service/tests/group_chat.rs': 4,
  'citadel-internal-service/tests/identity_support/p2p.rs': 1,
  'citadel-internal-service/tests/identity_support/requests.rs': 1,
  'citadel-internal-service/tests/multi_window_fan_out.rs': 1,
  'citadel-internal-service/tests/native_notices.rs': 1,
  'citadel-internal-service/tests/peer_file_support/mod.rs': 1,
  'citadel-internal-service/tests/server_reconnect.rs': 2,
  'citadel-internal-service/tests/supervisor_support/mod.rs': 1,
};

/** Every Rust file under a `tests` directory of the agent's workspace. */
function testFiles(dir, inTests) {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'target' || name === 'node_modules' || name.startsWith('.')) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return testFiles(path, inTests || name === 'tests');
    return inTests && name.endsWith('.rs') ? [path] : [];
  });
}

const files = testFiles(AGENT, false);
const byFile = Object.fromEntries(files
  .map((path) => [relative(AGENT, path), variantOnlyWaits(readFileSync(path, 'utf8'))])
  .filter(([file, found]) => found.length > 0 || file in KNOWN));
const problems = waitProblems(byFile, KNOWN, NEVER);
// Not vacuous: the agent's suite was read, and the helper this check points people to is in it.
if (files.length < 100) problems.push(`only ${files.length} test files were read under citadel-internal-service; the suite has more than a hundred`);
if (!files.some((path) => /fn is_sign_out_answer\(/.test(readFileSync(path, 'utf8')))) {
  problems.push('no test file defines `is_sign_out_answer` (tests/common/src/group_rejoin.rs), which this check points people to');
}

if (problems.length > 0) {
  console.error('\n  Tests that take a notification without reading whose it is:\n');
  for (const problem of problems) console.error(`    ${problem}`);
  console.error('');
  process.exit(1);
}
const known = Object.values(KNOWN).reduce((a, b) => a + b, 0);
console.log(`  ${files.length} agent test file(s): ${known} variant-only notification wait(s) known, none new  ok`);

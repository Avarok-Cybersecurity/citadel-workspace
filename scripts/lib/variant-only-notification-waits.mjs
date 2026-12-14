/**
 * Finds a test that takes a notification by its variant alone. Pure.
 *
 * The agent sends one stream of responses per connection, and a `…Notification` on it is not
 * always the answer to what the test just asked. `DisconnectNotification` is built in seven
 * places: the answer to this session's own Disconnect, a peer leaving, a lost link, another
 * window signing out. `matches!(r, InternalServiceResponse::DisconnectNotification(_))` ends on
 * whichever comes first. A sign-out helper written that way took the group owner's departure for
 * its own answer and signed back in while its session was still closing; the merge queue failed
 * once in 79 runs, and the failure was first read as a race in the product.
 *
 * `Variant(_)` is the mark: the payload that says whose notification it is (cid, peer_cid,
 * request_id) is thrown away unread. Binding it (`Variant(n)`) makes the compiler insist it is used.
 */

/** Rust source with comments blanked, so prose may name the pattern. Line numbers survive. */
export function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/**
 * @param {string} source a Rust test file
 * @returns {{ variant: string, line: number }[]} each notification variant matched with `(_)`
 */
export function variantOnlyWaits(source) {
  const code = withoutComments(source);
  const found = [];
  for (const match of code.matchAll(/\b(\w*Notification)\s*\(\s*_\s*\)/g)) {
    found.push({ variant: match[1], line: code.slice(0, match.index).split('\n').length });
  }
  return found;
}

/**
 * @param {Record<string, { variant: string, line: number }[]>} byFile what each test file holds
 * @param {Record<string, number>} known files allowed their present count of other notifications
 * @param {string[]} never variants that may not be taken by variant alone anywhere
 * @returns {string[]} what is wrong; empty when nothing is
 */
export function waitProblems(byFile, known, never) {
  const problems = [];
  for (const [file, found] of Object.entries(byFile)) {
    for (const hit of found.filter((f) => never.includes(f.variant))) {
      problems.push(`${file}:${hit.line}: ${hit.variant}(_) takes whoever's it is. Bind it and read cid, peer_cid and request_id (tests/common/src/group_rejoin.rs \`is_sign_out_answer\` does, for a sign-out's own answer).`);
    }
    const others = found.filter((f) => !never.includes(f.variant));
    const allowed = known[file] ?? 0;
    if (others.length > allowed) {
      problems.push(`${file}: ${others.length} notification(s) taken by variant alone (${others.map((f) => `${f.variant} at line ${f.line}`).join(', ')}); ${allowed} known. Bind the payload and read whose it is (cid, peer_cid, request_id; tests/common/src/group_rejoin.rs \`is_sign_out_answer\` does, for a sign-out's own answer).`);
    } else if (others.length < allowed) {
      problems.push(`${file}: ${others.length} notification(s) taken by variant alone, and ${allowed} are recorded as known. Lower its entry in scripts/check-test-waits-read-whose-notification.mjs so the slack cannot be spent.`);
    }
  }
  for (const file of Object.keys(known).filter((f) => !(f in byFile))) {
    problems.push(`${file}: recorded as known and not among the test files read. Remove its entry.`);
  }
  return problems;
}

// Run: node --test scripts/lib/variant-only-notification-waits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { variantOnlyWaits, waitProblems } from './variant-only-notification-waits.mjs';

// The helper as it reached master with #427, which failed release #442's merge queue once.
const HELPER_BEFORE = `
    let ended = recv_until(rx, "Disconnect answer", |r| {
        matches!(
            r,
            InternalServiceResponse::DisconnectNotification(_)
                | InternalServiceResponse::DisconnectFailure(_)
        )
    })
    .await;`;
const HELPER_AFTER = `
    let ended = recv_until(rx, "Disconnect answer", |r| {
        is_sign_out_answer(r, cid, request_id)
    })
    .await;
    // A peer's sign-out arrives as DisconnectNotification(_) too.
    matches!(r, InternalServiceResponse::DisconnectNotification(n) if n.cid == cid)`;

test('the sign-out helper that took a peer\'s departure for its answer is found', () => {
  assert.deepEqual(variantOnlyWaits(HELPER_BEFORE), [{ variant: 'DisconnectNotification', line: 5 }]);
  assert.match(waitProblems({ 'tests/common/src/group_rejoin.rs': variantOnlyWaits(HELPER_BEFORE) }, {}, ['DisconnectNotification'])[0],
    /group_rejoin\.rs:5: DisconnectNotification\(_\) takes whoever's it is/);
});

test('the helper that reads whose answer it is passes, and a comment may name the pattern', () => {
  assert.deepEqual(variantOnlyWaits(HELPER_AFTER), []);
});

test('a match arm, a spread-out pattern and a group notification are all seen', () => {
  const found = variantOnlyWaits('InternalServiceResponse::DisconnectNotification(_) => Some(()),\nGroupLeaveNotification(\n    _\n)\n');
  assert.deepEqual(found.map((f) => f.variant), ['DisconnectNotification', 'GroupLeaveNotification']);
});

test('answers that are not notifications are not this rule\'s subject', () => {
  assert.deepEqual(variantOnlyWaits('matches!(r, InternalServiceResponse::ConnectSuccess(_) | InternalServiceResponse::DisconnectFailure(_))'), []);
});

test('known sites may not grow, and slack may not be kept', () => {
  const one = [{ variant: 'PeerConnectNotification', line: 3 }];
  assert.deepEqual(waitProblems({ 'a.rs': one }, { 'a.rs': 1 }, ['DisconnectNotification']), []);
  assert.match(waitProblems({ 'a.rs': [...one, { variant: 'MessageNotification', line: 9 }] }, { 'a.rs': 1 }, [])[0], /2 notification\(s\) taken by variant alone.*1 known/);
  assert.match(waitProblems({ 'b.rs': one }, {}, [])[0], /0 known/);
  assert.match(waitProblems({ 'a.rs': [] }, { 'a.rs': 1 }, [])[0], /Lower its entry/);
  assert.match(waitProblems({}, { 'gone.rs': 1 }, [])[0], /Remove its entry/);
});

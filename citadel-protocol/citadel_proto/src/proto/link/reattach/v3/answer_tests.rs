//! A5 at the unit level: the answer opens only for its own session, attempt and path, and no
//! party in the path can rewrite its counts; the confirmation opens only under the session.
//!
//! Controls: compare neither echo in `open_resumed` → the other-attempt and other-path answers
//! open; send `Resumed` unsealed (return the body unencrypted from `sealed`) → the flipped
//! answer opens with a rewritten count.

use super::admission_fixture::frame;
use super::answer::*;
use crate::proto::link::reattach::tests::session_keys;

fn resumed(attempt: u64, path_nonce: [u8; 32]) -> Resumed {
    Resumed {
        attempt,
        path_nonce,
        latest_version: 0,
        received: 40,
        confirm_nonce: [3; 32],
        next_r: [4; 32],
    }
}

#[test]
fn a_resumed_answer_opens_only_for_its_own_attempt_and_path() {
    let ((client, server), (_, stranger)) = (session_keys(), session_keys());
    let binding = frame(0, 7, 0).binding;
    let answer = resumed(binding.attempt, binding.path_nonce);
    let seal = seal_resumed(&server, &answer).unwrap();
    assert_eq!(open_resumed(&client, &seal, &binding), Some(answer));
    for other in [
        resumed(binding.attempt + 1, binding.path_nonce),
        resumed(binding.attempt, [0xEE; 32]),
    ] {
        let seal = seal_resumed(&server, &other).unwrap();
        assert_eq!(open_resumed(&client, &seal, &binding), None, "{other:?}");
    }
    let foreign = seal_resumed(&stranger, &answer).unwrap();
    assert_eq!(open_resumed(&client, &foreign, &binding), None);
}

#[test]
fn a_tampered_resumed_answer_is_ignored() {
    let (client, server) = session_keys();
    let binding = frame(0, 7, 0).binding;
    let seal = seal_resumed(&server, &resumed(binding.attempt, binding.path_nonce)).unwrap();
    for at in 0..seal.len() {
        let mut flipped = seal.clone();
        flipped[at] ^= 0x01;
        assert_eq!(open_resumed(&client, &flipped, &binding), None, "byte {at}");
    }
}

#[test]
fn a_confirmation_names_its_attempt_and_opens_only_under_the_session() {
    let ((client, server), (stranger, _)) = (session_keys(), session_keys());
    let seal = seal_confirm(&client, 7, &[3; 32]).unwrap();
    assert_eq!(
        open_confirm(&server, &seal),
        Some((7, confirm_digest(&[3; 32])))
    );
    assert_ne!(confirm_digest(&[3; 32]), confirm_digest(&[4; 32]));
    let foreign = seal_confirm(&stranger, 7, &[3; 32]).unwrap();
    assert_eq!(open_confirm(&server, &foreign), None);
}

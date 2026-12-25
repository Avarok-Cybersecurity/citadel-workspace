//! What is signed to show a copy of an account: one label, used for nothing else, and what makes
//! the signature good for one answer, on one connection, of one run of one agent. Pure.

use citadel_internal_service_types::AccountProofChallenge;
use citadel_sdk::prelude::AccountSigningKey;

const LABEL: &[u8] = b"citadel-agent-account-copy-v1";
pub(super) const DRAWN: usize = 32;

/// Every field has one length, so no two statements read the same.
fn statement(challenge: &AccountProofChallenge, cid: u64) -> Option<Vec<u8>> {
    let lengths = challenge.run.len() == DRAWN && challenge.number.len() == DRAWN;
    lengths.then(|| {
        [
            LABEL,
            &[0],
            &challenge.run,
            &challenge.number,
            challenge.connection.as_bytes(),
            &cid.to_be_bytes(),
        ]
        .concat()
    })
}

/// `None` for a challenge no agent gives.
pub(super) fn sign(
    key: &AccountSigningKey,
    challenge: &AccountProofChallenge,
    cid: u64,
) -> Option<Vec<u8>> {
    statement(challenge, cid).map(|statement| key.sign(&statement))
}

pub(super) fn holds(
    public_key: &[u8],
    challenge: &AccountProofChallenge,
    cid: u64,
    signature: &[u8],
) -> bool {
    statement(challenge, cid)
        .is_some_and(|statement| AccountSigningKey::verifies(public_key, &statement, signature))
}

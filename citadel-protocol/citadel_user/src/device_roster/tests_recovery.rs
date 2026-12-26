//! What a verified recovery forgets, and that nothing short of one forgets it.

use super::tests::{claim, ek, issued, ratchet, Roster};
use crate::account_signing_key::AccountSigningKey;
use crate::device_cert::{DeviceId, RevocationList, FIRST_DEVICE};
use citadel_io::ErrorCode;

const NOW: u64 = 1_000_000;

fn key(seed: u8) -> AccountSigningKey {
    AccountSigningKey::from_seed([seed; 32])
}

fn list(signer: &AccountSigningKey, epoch: u64, revoked: Vec<DeviceId>) -> RevocationList {
    RevocationList::issue(signer, epoch, revoked).unwrap()
}

/// An account with devices 1 and 2 that published `key(1)` as its identity.
fn published() -> Roster {
    let mut roster = Roster::default();
    let grant = issued(&mut roster, 2);
    let _ = roster
        .enrol(&claim(2, &grant), ek(2), ratchet(), NOW)
        .unwrap();
    let _ = roster
        .publish(key(1).public_key(), list(&key(1), 3, vec![[9; 16]]))
        .unwrap();
    roster
}

fn pinned(roster: &Roster) -> Vec<u8> {
    roster.revocations().unwrap().identity_key.clone()
}

#[test]
fn the_recovered_device_publishes_its_own_identity() {
    let mut roster = published();
    roster.clear_devices();
    assert!(roster.revocations().is_none());
    let _ = roster
        .publish(key(2).public_key(), list(&key(2), 0, vec![]))
        .unwrap();
    assert_eq!(pinned(&roster), key(2).public_key());
    // The new identity is pinned, and the one it replaced is a stranger's.
    let earlier = roster.publish(key(1).public_key(), list(&key(1), 99, vec![]));
    assert_eq!(
        earlier.unwrap_err().code,
        ErrorCode::DeviceRevocationsRefused
    );
}

/// Whatever a device or the identity key can ask of the roster leaves the identity in place.
#[test]
fn nothing_a_device_or_the_signing_key_does_forgets_the_identity() {
    let mut roster = published();
    let stranger = roster.publish(key(2).public_key(), list(&key(2), 99, vec![]));
    assert_eq!(
        stranger.unwrap_err().code,
        ErrorCode::DeviceRevocationsRefused
    );
    let _ = roster
        .publish(key(1).public_key(), list(&key(1), 4, vec![[9; 16]]))
        .unwrap();
    let _grant = issued(&mut roster, 3);
    roster.withdraw(&[2; 16]).unwrap();
    assert!(roster.withdraw(&FIRST_DEVICE).is_err());
    assert_eq!(pinned(&roster), key(1).public_key());
}

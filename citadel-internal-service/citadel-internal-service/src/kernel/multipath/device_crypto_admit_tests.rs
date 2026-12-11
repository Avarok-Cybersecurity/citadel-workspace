//! A sender seals only to listed devices that verify under the account's pinned identity and
//! its newest revocation list, which a server cannot roll back.

use super::tests::{certificate, dev, device, identity, pinned, Pinned, ALICE, BOB, LAPTOP, PHONE};
use super::*;
use crate::kernel::multipath::admission::serve_revocations;
use citadel_multipath::path::{DeviceEntry, DeviceSet, Listing};
use citadel_multipath::plan::Presence;

const TABLET: [u8; 16] = [9; 16];

fn entry(device: DeviceId, key: DeviceKey) -> DeviceEntry {
    DeviceEntry {
        device,
        key,
        presence: Presence::Offline,
    }
}

/// Alice's laptop and phone as the server lists them, with `list` served.
fn alices(list: Option<&RevocationList>) -> Listing {
    let (_, laptop) = device(dev(ALICE, LAPTOP), pinned());
    let (_, phone) = device(dev(ALICE, PHONE), pinned());
    Listing {
        devices: DeviceSet(vec![
            entry(dev(ALICE, LAPTOP), laptop),
            entry(dev(ALICE, PHONE), phone),
        ]),
        revocations: list.map(|l| serve_revocations(l).unwrap()),
    }
}

fn revoking(epoch: u64, devices: Vec<[u8; 16]>) -> RevocationList {
    RevocationList::issue(&identity(ALICE), epoch, devices).unwrap()
}

fn bob() -> SealedDeviceCrypto<Pinned, super::tests::Counter> {
    device(dev(BOB, PHONE), pinned()).0
}

/// Control: pass `kept` instead of the newest list to `judge` → the phone is admitted.
#[test]
fn a_device_the_served_list_revokes_is_skipped_and_the_list_is_kept() {
    let mut bob = bob();
    let list = revoking(1, vec![PHONE]);
    let admitted = bob.admit(ALICE, &alices(Some(&list))).unwrap();
    assert_eq!(admitted, [Ok(()), Err(Unverified::Revoked)]);
    let kept = bob.identities.identity(ALICE).unwrap().1;
    assert_eq!(kept, Some(list), "the newest list seen is kept");
    let unlisted = bob.admit(ALICE, &alices(None)).unwrap();
    assert_eq!(
        unlisted,
        [Ok(()), Err(Unverified::Revoked)],
        "a server that then serves no list hides nothing"
    );
}

/// Control: drop the `StaleRevocations` arm of `admission::newest` (keep the served list) →
/// the older list is accepted and the phone admitted.
#[test]
fn an_older_list_after_a_newer_one_is_refused() {
    let mut bob = bob();
    bob.admit(ALICE, &alices(Some(&revoking(2, vec![PHONE]))))
        .unwrap();
    let older = bob.admit(ALICE, &alices(Some(&revoking(1, vec![]))));
    assert_eq!(
        older,
        Err(CryptoError::StaleRevocations { kept: 2, served: 1 })
    );
    let rival = bob.admit(ALICE, &alices(Some(&revoking(2, vec![]))));
    assert_eq!(
        rival,
        Err(CryptoError::StaleRevocations { kept: 2, served: 2 }),
        "another list at the kept epoch"
    );
}

#[test]
fn a_list_the_identity_did_not_sign_is_refused() {
    let mut bob = bob();
    let stranger = AccountSigningKey::from_seed([66; 32]);
    let forged = RevocationList::issue(&stranger, 5, vec![]).unwrap();
    let refused = bob.admit(ALICE, &alices(Some(&forged)));
    assert_eq!(refused, Err(CryptoError::RevocationsUnverified));
    let mut garbled = alices(None);
    garbled.revocations = Some(citadel_multipath::path::SignedRevocations(vec![1, 2, 3]));
    assert_eq!(
        bob.admit(ALICE, &garbled),
        Err(CryptoError::RevocationsUnverified)
    );
}

/// Control: map `BadCertificate` to `Ok` in `admission::judge` → the forged device is admitted.
#[test]
fn a_forged_certificate_is_skipped() {
    let mut bob = bob();
    let stranger = AccountSigningKey::from_seed([66; 32]);
    let cert =
        DeviceCertificate::issue(&stranger, TABLET, stranger.public_key(), 1, 0, None).unwrap();
    let (public, _) = citadel_kem_seal::keypair([5; 64]);
    let forged = PublishedMailboxKey::sign(&stranger, &stranger.public_key(), cert, public);
    let mut listing = alices(None);
    listing.devices.0.push(entry(
        dev(ALICE, TABLET),
        DeviceKey(forged.to_bytes().unwrap()),
    ));
    let admitted = bob.admit(ALICE, &listing).unwrap();
    assert_eq!(admitted, [Ok(()), Ok(()), Err(Unverified::Certificate)]);
}

#[test]
fn another_accounts_device_unpinned_accounts_and_garbage_are_skipped() {
    let mut bob = bob();
    let mut listing = alices(None);
    listing.devices.0[0].device = dev(BOB, LAPTOP);
    listing.devices.0[1].key = DeviceKey(vec![1, 2, 3]);
    let admitted = bob.admit(ALICE, &listing).unwrap();
    assert_eq!(
        admitted,
        [Err(Unverified::Certificate), Err(Unverified::Malformed)]
    );
    let (mut unaware, _) = device(dev(BOB, PHONE), Pinned::default());
    assert_eq!(
        unaware.admit(ALICE, &alices(None)).unwrap(),
        [Err(Unverified::Unpinned), Err(Unverified::Unpinned)]
    );
    let _ = certificate(dev(ALICE, LAPTOP));
}

use super::*;

fn root() -> AccountSigningKey {
    AccountSigningKey::from_seed([1; 32])
}

fn device_key() -> AccountSigningKey {
    AccountSigningKey::from_seed([2; 32])
}

fn approved(id: u8) -> ApprovedDevice {
    let certificate =
        DeviceCertificate::issue(&root(), [id; 16], device_key().public_key(), 7, 0, None)
            .expect("a well-formed device key");
    ApprovedDevice {
        certificate,
        label: format!("device {id}"),
    }
}

fn identity_with(ids: &[u8]) -> IdentityStanding {
    IdentityStanding {
        devices: ids.iter().map(|&id| approved(id)).collect(),
        ..IdentityStanding::first_device([0xAA; 16])
    }
}

fn certified() -> CertifiedStanding {
    CertifiedStanding {
        label: "phone".into(),
        identity_key: root().public_key(),
        certificate: approved(9).certificate,
        revocations: None,
    }
}

/// An account with no standing here signs as its own identity, carrying no list.
/// Control: make `sign(None, ..)` sign as a device → `device` is set and this fails.
#[test]
fn no_standing_is_the_first_device_and_signs_as_the_identity() {
    let auth = sign(None, &root(), b"body").unwrap();
    assert_eq!(auth.identity_key, root().public_key());
    assert!(auth.device.is_none());
    assert!(auth.revocations.is_none());
}

#[test]
fn the_identity_signs_as_itself_with_its_current_list() {
    let mut identity = identity_with(&[3]);
    identity.revocations = Some(identity.revoke(&root(), [3; 16]).unwrap());
    let auth = sign(
        Some(&Standing::Identity(identity.clone())),
        &root(),
        b"body",
    )
    .unwrap();
    assert_eq!(auth.identity_key, root().public_key());
    assert!(auth.device.is_none());
    assert_eq!(auth.revocations, identity.revocations);
}

/// A certified device names its identity, not its own key, and shows its certificate.
/// Control: return `KexAuth::sign_with` for `Certified` → the identity key is the device's.
#[test]
fn a_certified_device_signs_as_a_device_of_its_identity() {
    let device = certified();
    let auth = sign(
        Some(&Standing::Certified(device.clone())),
        &device_key(),
        b"b",
    )
    .unwrap();
    assert_eq!(auth.identity_key, root().public_key());
    assert_ne!(auth.identity_key, device_key().public_key());
    assert_eq!(auth.device, Some(device.certificate));
}

/// A sign-in window has no identity to sign as: its stages go unsigned, so a peer that pinned
/// the account refuses them (the SDK's `kex_auth_judge`: `MissingSignature`).
/// Control: sign as the window's own key for `SignInWindow` → a signature is returned.
#[test]
fn a_sign_in_window_signs_no_key_exchange() {
    let window = Standing::SignInWindow(super::SignInWindowStanding {
        device_id: [9; 16],
        app: "notes.example".into(),
    });
    assert!(sign(Some(&window), &device_key(), b"b").is_none());
}

#[test]
fn a_revoke_signs_the_next_epoch_and_keeps_what_was_revoked_before() {
    let mut identity = identity_with(&[3, 4]);
    let first = identity.revoke(&root(), [3; 16]).unwrap();
    assert_eq!((first.epoch, first.revoked.clone()), (1, vec![[3; 16]]));
    assert!(first.verify(&root().public_key()).is_ok());
    identity.revocations = Some(first);
    let second = identity.revoke(&root(), [4; 16]).unwrap();
    assert_eq!((second.epoch, second.revoked), (2, vec![[3; 16], [4; 16]]));
    assert_eq!(identity.live_devices().count(), 1);
}

/// Control: drop either check in `revoke` → the matching assertion fails.
#[test]
fn a_revoke_of_a_stranger_or_of_a_revoked_device_is_refused() {
    let mut identity = identity_with(&[3]);
    assert_eq!(
        identity.revoke(&root(), [8; 16]),
        Err(RevokeRefused::NotApproved)
    );
    identity.revocations = Some(identity.revoke(&root(), [3; 16]).unwrap());
    assert_eq!(
        identity.revoke(&root(), [3; 16]),
        Err(RevokeRefused::AlreadyRevoked)
    );
}

#[test]
fn the_book_round_trips_and_garbage_is_an_error() {
    let mut book = StandingBook::default();
    book.set(5, Standing::Identity(identity_with(&[3])));
    book.set(6, Standing::Certified(certified()));
    let back = StandingBook::decode(&book.encode().unwrap()).unwrap();
    assert_eq!(back, book);
    assert_eq!(back.get(7), None);
    assert!(StandingBook::decode(b"{not json").is_err());
}

/// The answered offers survive the book's encoding: they are what refuses a replayed offer
/// after a restart. Control: encode the book as JSON → nonce-keyed maps do not encode.
#[test]
fn answered_offers_survive_the_encoding() {
    use citadel_sdk::prelude::device_pairing::JoiningDevice;
    let mut identity = identity_with(&[]);
    let joining = JoiningDevice::new(device_key(), None, 100).unwrap();
    identity.used_offers.claim(joining.offer(), 100).unwrap();
    let mut book = StandingBook::default();
    book.set(5, Standing::Identity(identity));
    book.set_sign_in(5, DeviceSignInSecret(vec![7; 80]));
    let back = StandingBook::decode(&book.encode().unwrap()).unwrap();
    assert_eq!(back, book);
    let Some(Standing::Identity(mut kept)) = back.get(5).cloned() else {
        panic!("kept")
    };
    assert!(kept.used_offers.claim(joining.offer(), 101).is_err());
}

/// The server is given the identity before anything was revoked: an empty list at epoch 0,
/// signed by the root and kept, so a first revoke is epoch 1. A list already signed is the one
/// published, unchanged.
/// Control: make `published_list` return the list without keeping it → `revocations` is None.
#[test]
fn the_published_list_is_the_current_one_or_an_empty_one_at_epoch_0() {
    let identity = identity_with(&[3]);
    let (kept, list) = identity.published_list(&root()).unwrap();
    assert_eq!((list.epoch, list.revoked.len()), (0, 0));
    list.verify(&root().public_key())
        .expect("signed by the root");
    assert_eq!(kept.revocations.as_ref(), Some(&list));
    assert_eq!(kept.revoke(&root(), [3; 16]).unwrap().epoch, 1);
    let mut revoked = identity_with(&[3]);
    revoked.revocations = Some(revoked.revoke(&root(), [3; 16]).unwrap());
    let (unchanged, again) = revoked.published_list(&root()).unwrap();
    assert_eq!(
        (unchanged, Some(again)),
        (revoked.clone(), revoked.revocations)
    );
}

fn book(entries: Vec<(u64, Standing)>) -> StandingBook {
    let mut book = StandingBook::default();
    for (cid, standing) in entries {
        book.set(cid, standing);
        book.set_sign_in(cid, DeviceSignInSecret(vec![cid as u8]));
    }
    book
}

#[test]
fn another_agents_standings_are_added_and_an_older_or_other_one_is_not() {
    let mut revoked = identity_with(&[3]);
    revoked.revocations = Some(revoked.revoke(&root(), [3; 16]).unwrap());
    let of = std::collections::BTreeSet::from([1, 2, 3]);
    let mut own = book(vec![
        (1, Standing::Identity(revoked.clone())),
        (2, Standing::Certified(certified())),
    ]);
    own.set_sign_in(2, DeviceSignInSecret(b"own".to_vec()));
    let later = identity_with(&[3, 4]);
    own.add_of(
        book(vec![
            (1, Standing::Identity(later.clone())),
            (2, Standing::Identity(identity_with(&[]))),
            (3, Standing::Certified(certified())),
            (4, Standing::Certified(certified())),
        ]),
        &of,
    );
    let kept = Standing::Identity(revoked.clone());
    assert_eq!(own.get(1), Some(&kept), "a revocation is not undone");
    assert_eq!(own.get(2), Some(&Standing::Certified(certified())));
    assert_eq!(own.sign_in(2), Some(&DeviceSignInSecret(b"own".to_vec())));
    assert_eq!(own.get(3), Some(&Standing::Certified(certified())));
    assert!(own.get(4).is_none() && own.sign_in(4).is_none());

    let mut own = book(vec![(1, Standing::Identity(identity_with(&[3])))]);
    own.add_of(book(vec![(1, Standing::Identity(later.clone()))]), &of);
    assert_eq!(
        own.get(1),
        Some(&Standing::Identity(later)),
        "a device paired since"
    );
}

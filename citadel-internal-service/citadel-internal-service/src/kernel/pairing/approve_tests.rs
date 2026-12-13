//! Both sides of a pairing, in memory, with no server: what each step refuses, and what a
//! sealed grant makes of the new device. `join_tests.rs` covers the joining side's own checks.

use super::*;
use crate::kernel::pairing::codec::{AccountBlob, HandoverBlob};
use crate::kernel::pairing::join;
use citadel_sdk::prelude::device_pairing::ConfirmedJoin;
use citadel_user::device_roster::DeviceEnrolmentGrant;

pub(crate) const NOW: u64 = 1_000_000;
/// The digest of the joining device's push wake key, in its offer.
pub(crate) const WAKE: [u8; 32] = [0x77; 32];

pub(crate) fn root() -> AccountSigningKey {
    AccountSigningKey::from_seed([1; 32])
}

pub(crate) fn account(handover: Option<HandoverBlob>) -> AccountBlob {
    AccountBlob {
        username: "alice".into(),
        server_addr: "127.0.0.1:25000".into(),
        enrolment: DeviceEnrolmentGrant {
            grant_id: [2; 16],
            secret: [3; 32],
            expires_at_ms: 9,
        },
        revfs_roots: vec![4; 32],
        handover,
    }
}

/// A new device's offer, answered by `standing`'s root: the joining side's confirmed pairing,
/// the approver's, and the approver's next standing.
pub(crate) fn answered(
    standing: Option<&Standing>,
    seed: u8,
) -> (ConfirmedJoin, ConfirmedApproval, Standing) {
    let (joining, offer) = join::begin(
        AccountSigningKey::from_seed([seed; 32]),
        "phone".into(),
        Some(WAKE),
        NOW,
    )
    .unwrap();
    let code = joining.code();
    let (next, pairing) = begin(standing, &root(), &code, offer, NOW).unwrap();
    let heard = joining.receive_hello(pairing.hello()).unwrap();
    assert_eq!(heard.short_code(), pairing.short_code());
    (heard.confirm(), pairing.confirm(), next)
}

pub(crate) fn sealing(handover: Option<HandoverBlob>) -> Sealing<'static> {
    static ROOT: std::sync::OnceLock<AccountSigningKey> = std::sync::OnceLock::new();
    Sealing {
        key: ROOT.get_or_init(root),
        label: "phone".into(),
        account: account(handover),
        now_s: NOW,
    }
}

/// Both certificates, the new device's and the root's record of it, vouch for the wake key the
/// offer named. Control: pass `None` as the digest in `seal`'s `DeviceCertificate::issue` →
/// the root's record names no wake key.
#[test]
fn a_sealed_grant_makes_the_new_device_a_certified_device_of_the_root() {
    let (join, approval, standing) = answered(None, 5);
    let (standing, grant, device_id) = seal(Some(&standing), approval, sealing(None)).unwrap();
    let Standing::Identity(identity) = &standing else {
        panic!("the approver stays the root")
    };
    assert_eq!(
        identity.device_id, FIRST_DEVICE,
        "a root with no standing is the first device"
    );
    assert_eq!(identity.devices.len(), 1);
    assert_eq!(identity.devices[0].certificate.device_id, device_id);
    assert_eq!(identity.devices[0].certificate.wake_key_digest, Some(WAKE));
    let opened = join::open(join, &grant, "phone".into(), None).unwrap();
    assert!(!opened.primary());
    assert_eq!(opened.device_id, device_id);
    assert_eq!(opened.account.username, "alice");
    assert_eq!(opened.account.revfs_roots, vec![4; 32]);
    let Standing::Certified(device) = opened.standing else {
        panic!("the new device is certified")
    };
    assert_eq!(device.identity_key, root().public_key());
    assert_eq!(
        device.certificate.device_key,
        AccountSigningKey::from_seed([5; 32]).public_key()
    );
    assert!(device.certificate.verify(&root().public_key()).is_ok());
    assert_eq!(device.certificate.wake_key_digest, Some(WAKE));
}

/// Control: answer offers with `UsedOffers::none()` instead of the standing's → a replay passes.
#[test]
fn an_offer_is_answered_once() {
    let (joining, offer) = join::begin(
        AccountSigningKey::from_seed([5; 32]),
        "phone".into(),
        None,
        NOW,
    )
    .unwrap();
    let code = joining.code();
    let (next, _) = begin(None, &root(), &code, offer.clone(), NOW).unwrap();
    let replayed = begin(Some(&next), &root(), &code, offer, NOW);
    assert!(replayed.err().is_some_and(|why| why.contains("refused")));
}

#[test]
fn an_offer_that_is_not_the_scanned_code_is_refused() {
    let (joining, _) = join::begin(
        AccountSigningKey::from_seed([5; 32]),
        "phone".into(),
        None,
        NOW,
    )
    .unwrap();
    let (_, other) = join::begin(
        AccountSigningKey::from_seed([6; 32]),
        "phone".into(),
        None,
        NOW,
    )
    .unwrap();
    assert!(begin(None, &root(), &joining.code(), other, NOW).is_err());
}

#[test]
fn a_certified_device_approves_nothing() {
    let (join, approval, standing) = answered(None, 5);
    let (_, grant, _) = seal(Some(&standing), approval, sealing(None)).unwrap();
    let certified = join::open(join, &grant, "phone".into(), None)
        .unwrap()
        .standing;
    let (joining, offer) = join::begin(
        AccountSigningKey::from_seed([7; 32]),
        "tablet".into(),
        None,
        NOW,
    )
    .unwrap();
    let refused = begin(Some(&certified), &root(), &joining.code(), offer, NOW);
    assert_eq!(refused.err(), Some(ONLY_THE_PRIMARY.to_string()));
}

/// A grant sealed for one pairing does not open in another, even of the same approver.
#[test]
fn a_grant_opens_only_on_the_device_it_was_sealed_to() {
    let (_, approval, standing) = answered(None, 5);
    let (other_join, _, _) = answered(None, 6);
    let (_, grant, _) = seal(Some(&standing), approval, sealing(None)).unwrap();
    assert!(join::open(other_join, &grant, "x".into(), None).is_err());
}

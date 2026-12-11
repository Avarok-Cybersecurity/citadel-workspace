//! What this device publishes verifies, as the server checks it: a certified device's, and a
//! fresh root's (which issues its own certificate). A device that is neither publishes nothing,
//! and a published key fits the servers' 16 KiB `max_key_bytes`.

use super::*;
use crate::kernel::p2p_kex::standing::CertifiedStanding;
use citadel_sdk::prelude::device_cert::{DeviceCertificate, FIRST_DEVICE};

const KEY: &[u8] = b"this device's mailbox key";
/// An ML-KEM-768 encapsulation key's length.
const ML_KEM_768_KEY: usize = 1184;

fn root() -> AccountSigningKey {
    AccountSigningKey::from_seed([1; 32])
}

fn phone() -> AccountSigningKey {
    AccountSigningKey::from_seed([2; 32])
}

fn decoded(key: DeviceKey) -> PublishedMailboxKey {
    PublishedMailboxKey::from_bytes(&key.0).expect("a published key")
}

/// Control: sign with `root()` in the Certified arm's identity → the phone's key BadSignature.
#[test]
fn a_certified_devices_key_verifies_under_its_identity() {
    let certificate = DeviceCertificate::issue(&root(), [7; 16], phone().public_key(), 1, 0, None);
    let standing = Standing::Certified(CertifiedStanding {
        label: "phone".into(),
        identity_key: root().public_key(),
        certificate: certificate.expect("issued"),
        revocations: None,
    });
    let (kept, key) =
        published_mailbox_key(Some(&standing), &phone(), [7; 16], 1, KEY.to_vec()).expect("signed");
    let key = decoded(key);
    assert_eq!(key.verify(&root().public_key(), None, &[7; 16]), Ok(()));
    assert_eq!((kept, key.mailbox_key), (None, KEY.to_vec()));
}

#[test]
fn a_fresh_root_publishes_a_vouched_key_under_the_certificate_it_issued() {
    let (kept, key) =
        published_mailbox_key(None, &root(), FIRST_DEVICE, 1, KEY.to_vec()).expect("signed");
    assert!(kept.is_some(), "the root's new certificate is kept");
    let key = decoded(key);
    assert_eq!(
        key.verify(&root().public_key(), None, &FIRST_DEVICE),
        Ok(())
    );
}

#[test]
fn a_device_that_is_not_the_root_and_has_no_certificate_publishes_nothing() {
    assert!(published_mailbox_key(None, &phone(), [7; 16], 1, KEY.to_vec()).is_err());
}

/// The largest a published key gets: an ML-KEM-768 key under a certificate that also vouches for
/// a wake key, 9851 bytes, which the servers' 16 KiB `max_key_bytes` (16384) holds.
#[test]
fn a_published_ml_kem_768_key_is_at_most_9851_bytes() {
    let wake = vec![5; crate::kernel::p2p_kex::wake::WAKE_KEY_LEN];
    let (standing, _) = crate::kernel::p2p_kex::wake::certify(None, &root(), &wake, 1).unwrap();
    let mailbox_key = vec![0; ML_KEM_768_KEY];
    let (_, key) =
        published_mailbox_key(Some(&standing), &root(), FIRST_DEVICE, 1, mailbox_key).unwrap();
    assert_eq!(key.0.len(), 9851);
    let (_, bare) =
        published_mailbox_key(None, &root(), FIRST_DEVICE, 1, vec![0; ML_KEM_768_KEY]).unwrap();
    assert!(bare.0.len() < key.0.len());
}

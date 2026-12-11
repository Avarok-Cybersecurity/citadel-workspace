//! The device views and the revoke decision, without a session. That a revoked device is
//! refused by its peers is proved end to end (tests/a_device_joins_by_pairing.rs).

use super::*;
use crate::kernel::p2p_kex::standing::{ApprovedDevice, CertifiedStanding, IdentityStanding};
use citadel_sdk::prelude::device_cert::DeviceCertificate;

fn root() -> AccountSigningKey {
    AccountSigningKey::from_seed([1; 32])
}

fn approved(id: u8) -> ApprovedDevice {
    let key = AccountSigningKey::from_seed([id; 32]).public_key();
    ApprovedDevice {
        certificate: DeviceCertificate::issue(&root(), [id; 16], key, 5, 0, None).unwrap(),
        label: format!("device {id}"),
    }
}

fn primary_with(ids: &[u8]) -> Standing {
    Standing::Identity(IdentityStanding {
        devices: ids.iter().map(|&id| approved(id)).collect(),
        ..IdentityStanding::first_device([0xAA; 16])
    })
}

fn certified(list: Option<RevocationList>) -> Standing {
    Standing::Certified(CertifiedStanding {
        label: "phone".into(),
        identity_key: root().public_key(),
        certificate: approved(3).certificate,
        revocations: list,
    })
}

#[test]
fn a_first_device_is_the_primary_and_the_last_device() {
    let info = standing_info(7, None, &root(), Uuid::nil());
    assert_eq!(info.role, DeviceRole::Primary);
    assert!(info.is_last_device);
    assert_eq!(info.revocation_epoch, 0);
    assert_eq!(
        Some(info.identity_fingerprint),
        grouped_fingerprint_of(&root().public_key())
    );
}

/// Control: compute `is_last_device` from `devices.is_empty()` → a primary whose only device
/// is revoked reads as not the last, and this fails.
#[test]
fn a_primary_is_the_last_device_once_every_other_is_revoked() {
    let standing = primary_with(&[3]);
    assert!(!standing_info(7, Some(&standing), &root(), Uuid::nil()).is_last_device);
    let (revoked, (list, identity_key)) = revoke(Some(&standing), &root(), [3; 16]).unwrap();
    assert_eq!(identity_key, root().public_key());
    assert_eq!(list.epoch, 1);
    let info = standing_info(7, Some(&revoked), &root(), Uuid::nil());
    assert!(info.is_last_device);
    assert_eq!(info.revocation_epoch, 1);
    let listed = devices_info(7, Some(&revoked), Uuid::nil()).devices;
    assert_eq!(listed.len(), 1);
    assert!(listed[0].revoked);
    assert_eq!(listed[0].device_id_hex, hex::encode([3u8; 16]));
}

/// Control: let `revoke` take a certified standing's key as a root → this fails.
#[test]
fn a_certified_device_cannot_revoke() {
    let device_key = AccountSigningKey::from_seed([3; 32]);
    let refused = revoke(Some(&certified(None)), &device_key, [4; 16]);
    assert!(refused.unwrap_err().contains("only the primary"));
}

#[test]
fn a_certified_device_names_its_identity_and_sees_its_own_revocation() {
    let info = standing_info(7, Some(&certified(None)), &root(), Uuid::nil());
    assert_eq!(info.role, DeviceRole::Certified);
    assert_eq!(info.device_id_hex, Some(hex::encode([3u8; 16])));
    assert!(!info.is_last_device);
    let (_, (list, _)) = revoke(Some(&primary_with(&[3])), &root(), [3; 16]).unwrap();
    let revoked = certified(Some(list));
    assert_eq!(
        standing_info(7, Some(&revoked), &root(), Uuid::nil()).role,
        DeviceRole::Revoked
    );
    assert_eq!(
        devices_info(7, Some(&revoked), Uuid::nil()).role,
        DeviceRole::Revoked
    );
}

#[test]
fn a_device_id_is_32_hex_characters() {
    assert_eq!(parse_device_id(&hex::encode([9u8; 16])), Ok([9; 16]));
    assert!(parse_device_id("zz").is_err());
    assert!(parse_device_id(&hex::encode([9u8; 15])).is_err());
}

#[test]
fn a_device_that_approved_nothing_has_nothing_to_revoke() {
    assert!(revoke(None, &root(), [4; 16]).is_err());
}

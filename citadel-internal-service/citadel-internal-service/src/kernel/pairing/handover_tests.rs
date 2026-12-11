use super::*;
use crate::kernel::p2p_kex::standing::IdentityStanding;
use crate::kernel::pairing::approve::tests::root;

fn primary() -> Standing {
    Standing::Identity(IdentityStanding::first_device([0xAA; 16]))
}

/// The old primary is among the devices it hands over, under a fresh key the root certified
/// for its own device id; then it stands as that certified device of the same identity.
/// Control: certify `root.public_key()` in `prepare` → the old primary would sign as a device
/// with the root it gave away, and the key check fails.
#[test]
fn the_old_primary_becomes_a_certified_device_of_the_same_identity() {
    let fresh = AccountSigningKey::from_seed([3; 32]);
    let (blob, handing) =
        prepare(Some(&primary()), &root(), fresh.clone(), "laptop".into(), 9).unwrap();
    assert_eq!(blob.root.public_key(), root().public_key());
    assert_eq!(blob.devices.len(), 1);
    let certificate = &blob.devices[0].certificate;
    assert_eq!(certificate.device_id, [0xAA; 16]);
    assert_eq!(certificate.device_key, fresh.public_key());
    assert!(certificate.verify(&root().public_key()).is_ok());
    let next = hand_over(Some(&primary()), root().public_key(), &handing).unwrap();
    let Standing::Certified(device) = next else {
        panic!("certified")
    };
    assert_eq!(device.identity_key, root().public_key());
    assert_eq!(&device.certificate, certificate);
}

#[test]
fn only_the_primary_hands_over() {
    let fresh = AccountSigningKey::from_seed([3; 32]);
    assert!(prepare(None, &root(), fresh.clone(), "laptop".into(), 9).is_err());
    let (_, handing) = prepare(Some(&primary()), &root(), fresh, "laptop".into(), 9).unwrap();
    let certified = hand_over(Some(&primary()), root().public_key(), &handing).unwrap();
    assert!(hand_over(Some(&certified), root().public_key(), &handing).is_err());
    assert!(hand_over(None, root().public_key(), &handing).is_err());
}

const DIGEST: [u8; 32] = [7; 32];
const DEVICE: [u8; 16] = [0xBB; 16];

/// The new primary's proof opens the old primary's root only for the pairing it answered and the
/// device it sealed for. Controls: sign with another key, or over another digest, in `prove` →
/// the first assertion fails; accept `None` in `verify_proof` → the missing case passes.
#[test]
fn only_the_roots_proof_for_this_pairing_and_device_completes_a_handover() {
    let proof = prove(&root(), &DIGEST, &DEVICE);
    let key = root().public_key();
    assert!(verify_proof(&key, &DIGEST, &DEVICE, Some(&proof)).is_ok());
    assert!(verify_proof(&key, &DIGEST, &DEVICE, None).is_err());
    let forged = prove(&AccountSigningKey::from_seed([9; 32]), &DIGEST, &DEVICE);
    assert!(verify_proof(&key, &DIGEST, &DEVICE, Some(&forged)).is_err());
    assert!(verify_proof(&key, &[8; 32], &DEVICE, Some(&proof)).is_err());
    assert!(verify_proof(&key, &DIGEST, &[0xCC; 16], Some(&proof)).is_err());
    assert!(verify_proof(&key, &DIGEST, &DEVICE, Some(&proof[1..])).is_err());
}

/// The old primary's own wake key stays certified after it hands the root over, so its push
/// registration remains valid at the server.
/// Control: certify `None` in place of `own_wake_key(identity)` in `prepare` → no wake key.
#[test]
fn the_old_primary_keeps_its_certified_wake_key() {
    let wake = vec![0x44; crate::kernel::p2p_kex::wake::WAKE_KEY_LEN];
    let (standing, _) = crate::kernel::p2p_kex::wake::certify(None, &root(), &wake, 5).unwrap();
    let fresh = AccountSigningKey::from_seed([3; 32]);
    let (_, handing) = prepare(Some(&standing), &root(), fresh, "laptop".into(), 9).unwrap();
    assert_eq!(
        handing.certificate.wake_key_digest,
        Some(citadel_user::device_cert_wake::wake_key_digest(&wake))
    );
}

//! Notice v2 signatures (wake-notifications-decisions.md, stage 3), with the negative controls the
//! stage names: a flipped byte, another device's notice, an expired notice, the wrong key.

use super::notice::{NoticeRefused, NoticeV2};
use super::signer::{WakeSigningKey, SIGNATURE_LEN, VERIFYING_KEY_LEN};
use citadel_workspace_types::wake_notices::WakeKind;

const NOW: u64 = 1_800_000_000_000;

fn wake_key(n: u8) -> WakeSigningKey {
    WakeSigningKey::from_identity_seed(&[n; 32])
}

fn notice() -> NoticeV2 {
    NoticeV2 {
        kind: WakeKind::Call,
        issued_at_ms: NOW,
        expires_at_ms: NOW + 86_400_000,
        server: "acme.work.avarok.net".to_string(),
        account: "bob@acme.work.avarok.net".to_string(),
        device_id: "device-b1".to_string(),
        sender: "alice@acme.work.avarok.net".to_string(),
        sender_name: "Alice Liddell".to_string(),
        token: "t".repeat(43),
        text_digest: Some([7; 32]),
    }
}

#[test]
fn a_signed_notice_opens_on_its_device_and_fits_a_push() {
    let key = wake_key(1);
    let bytes = notice().sign(&key).unwrap();
    assert_eq!(key.verifying_key().len(), VERIFYING_KEY_LEN);
    assert_eq!(
        NoticeV2::open(&bytes, &key.verifying_key(), "device-b1", NOW),
        Ok(notice())
    );
    // RFC 8291 leaves 3993 bytes; the ML-KEM-768 seal takes 1088 and its AEAD 16 + 12 of nonce.
    let room = 3993 - 1088 - 28 - bytes.len();
    assert!(
        room >= 230 - 32,
        "{} bytes of notice leaves {room} for text",
        bytes.len()
    );
    assert_eq!(
        bytes.len() - notice().signed_part().unwrap().len(),
        SIGNATURE_LEN
    );
}

#[test]
fn every_flipped_byte_is_refused() {
    let key = wake_key(1);
    let bytes = notice().sign(&key).unwrap();
    for at in (0..bytes.len()).step_by(97).chain([bytes.len() - 1]) {
        let mut flipped = bytes.clone();
        flipped[at] ^= 0x01;
        assert!(
            NoticeV2::open(&flipped, &key.verifying_key(), "device-b1", NOW).is_err(),
            "byte {at}"
        );
    }
}

#[test]
fn another_devices_notice_an_expired_one_and_another_key_are_refused() {
    let key = wake_key(1);
    let bytes = notice().sign(&key).unwrap();
    let vk = key.verifying_key();
    assert_eq!(
        NoticeV2::open(&bytes, &vk, "device-b2", NOW),
        Err(NoticeRefused::OtherDevice)
    );
    let expiry = notice().expires_at_ms;
    assert_eq!(
        NoticeV2::open(&bytes, &vk, "device-b1", expiry),
        Err(NoticeRefused::Expired)
    );
    assert_eq!(
        NoticeV2::open(&bytes, &wake_key(2).verifying_key(), "device-b1", NOW),
        Err(NoticeRefused::BadSignature)
    );
}

#[test]
fn the_wake_key_is_not_the_identity_key_and_is_stable() {
    assert_eq!(wake_key(1).verifying_key(), wake_key(1).verifying_key());
    assert_ne!(wake_key(1).verifying_key(), wake_key(2).verifying_key());
    let identity = citadel_identity::ServerKey::from_seed(&[1; 32]);
    assert_ne!(
        identity.public_key().as_bytes()[..32],
        wake_key(1).verifying_key()[..32]
    );
}

#[test]
fn a_notice_of_another_version_or_cut_short_is_refused() {
    let key = wake_key(1);
    let mut bytes = notice().sign(&key).unwrap();
    let vk = key.verifying_key();
    assert_eq!(
        NoticeV2::open(&bytes[..100], &vk, "device-b1", NOW),
        Err(NoticeRefused::Malformed)
    );
    bytes[1] = 2;
    assert_eq!(
        NoticeV2::open(&bytes, &vk, "device-b1", NOW),
        Err(NoticeRefused::UnknownVersion)
    );
}

#[test]
fn a_field_over_255_bytes_is_refused_when_signing() {
    let long = NoticeV2 {
        sender_name: "x".repeat(256),
        ..notice()
    };
    assert!(long.sign(&wake_key(1)).is_err());
}

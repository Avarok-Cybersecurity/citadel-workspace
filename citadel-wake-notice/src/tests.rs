//! Notice v2, both kinds of body: a catch-up and a member's wake open only when signed by the
//! server's key, for this device, before they expire. An unsigned or forged notice is no notice.

use crate::{Notice, NoticeBody, NoticeRefused, WakeKind, NOTICE_CONTEXT, SIGNATURE_LEN};
use ml_dsa::{Keypair, MlDsa44, Seed, SigningKey};

const NOW: u64 = 1_800_000_000_000;
const DEVICE: &str = "0123456789abcdef0123456789abcdef";

pub(crate) fn key(n: u8) -> SigningKey<MlDsa44> {
    SigningKey::<MlDsa44>::from_seed(&Seed::from([n; 32]))
}

fn vk(n: u8) -> Vec<u8> {
    key(n).verifying_key().encode().as_slice().to_vec()
}

pub fn signed_by(n: u8, notice: &Notice) -> Vec<u8> {
    notice
        .sign(|m| {
            let s = key(n)
                .expanded_key()
                .sign_deterministic(m, NOTICE_CONTEXT)
                .map_err(|_| "sign".to_string())?;
            Ok(s.encode().as_slice().to_vec())
        })
        .unwrap()
}

fn notice(body: NoticeBody) -> Notice {
    Notice {
        issued_at_ms: NOW,
        expires_at_ms: NOW + 86_400_000,
        server: "acme.work.avarok.net".into(),
        account: "bob".into(),
        device_id: DEVICE.into(),
        body,
    }
}

fn catch_up() -> Notice {
    notice(NoticeBody::MailboxCatchUp {
        up_to: u64::MAX - 1,
    })
}

fn wake() -> Notice {
    notice(NoticeBody::Wake {
        kind: WakeKind::Call,
        sender: "alice".into(),
        sender_name: "Alice \"Al\" Liddell\n".into(),
        token: "t".repeat(43),
        text_digest: Some([7; 32]),
    })
}

#[test]
fn both_kinds_open_signed_for_their_device_and_say_what_they_are() {
    for n in [catch_up(), wake()] {
        assert_eq!(Notice::open(&signed_by(1, &n), &vk(1), DEVICE, NOW), Ok(n));
    }
}

#[test]
fn an_unsigned_or_forged_notice_is_no_notice() {
    for n in [catch_up(), wake()] {
        let signed = signed_by(1, &n);
        let bare = n.signed_part().unwrap();
        // Unsigned: the bare notice, and the bare notice padded to a signature's length.
        assert!(Notice::open(&bare, &vk(1), DEVICE, NOW).is_err());
        let mut padded = bare.clone();
        padded.extend(vec![0; SIGNATURE_LEN]);
        assert_eq!(
            Notice::open(&padded, &vk(1), DEVICE, NOW),
            Err(NoticeRefused::BadSignature)
        );
        // Forged: another key, and every flipped byte.
        assert_eq!(
            Notice::open(&signed_by(2, &n), &vk(1), DEVICE, NOW),
            Err(NoticeRefused::BadSignature)
        );
        for at in (0..signed.len()).step_by(89).chain([signed.len() - 1]) {
            let mut flipped = signed.clone();
            flipped[at] ^= 1;
            assert!(
                Notice::open(&flipped, &vk(1), DEVICE, NOW).is_err(),
                "byte {at}"
            );
        }
    }
}

#[test]
fn another_devices_an_expired_or_another_versions_notice_is_refused() {
    let signed = signed_by(1, &catch_up());
    let other = "fedcba9876543210fedcba9876543210";
    assert_eq!(
        Notice::open(&signed, &vk(1), other, NOW),
        Err(NoticeRefused::OtherDevice)
    );
    let expiry = catch_up().expires_at_ms;
    assert_eq!(
        Notice::open(&signed, &vk(1), DEVICE, expiry),
        Err(NoticeRefused::Expired)
    );
    let mut v3 = signed.clone();
    v3[0] = 3;
    assert_eq!(
        Notice::open(&v3, &vk(1), DEVICE, NOW),
        Err(NoticeRefused::UnknownVersion)
    );
    assert_eq!(
        Notice::open(&signed[..100], &vk(1), DEVICE, NOW),
        Err(NoticeRefused::Malformed)
    );
}

#[test]
fn a_field_over_255_bytes_or_a_wrong_sized_signature_is_refused_when_signing() {
    let long = Notice {
        account: "x".repeat(256),
        ..catch_up()
    };
    assert!(long.sign(|_| Ok(vec![0; SIGNATURE_LEN])).is_err());
    assert!(catch_up().sign(|_| Ok(vec![0; 10])).is_err());
}

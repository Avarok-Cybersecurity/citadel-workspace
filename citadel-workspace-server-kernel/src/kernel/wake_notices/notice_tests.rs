//! The server's side of notice v2: its wake key signs notices the device's check accepts, and only
//! that key's. The codec itself, with its negative controls, is tested in citadel-wake-notice.

use super::notice::{notice_kind, sign, Notice, NoticeBody, NoticeRefused};
use super::signer::WakeSigningKey;
use citadel_wake_notice::{SIGNATURE_LEN, VERIFYING_KEY_LEN};
use citadel_workspace_types::wake_notices::WakeKind;

const NOW: u64 = 1_800_000_000_000;

fn wake_key(n: u8) -> WakeSigningKey {
    WakeSigningKey::from_identity_seed(&[n; 32])
}

fn notice(body: NoticeBody) -> Notice {
    Notice {
        issued_at_ms: NOW,
        expires_at_ms: NOW + 86_400_000,
        server: "acme.work.avarok.net".to_string(),
        account: "bob@acme.work.avarok.net".to_string(),
        device_id: "device-b1".to_string(),
        body,
    }
}

fn wake() -> Notice {
    notice(NoticeBody::Wake {
        kind: notice_kind(WakeKind::Call),
        sender: "alice@acme.work.avarok.net".to_string(),
        sender_name: "Alice Liddell".to_string(),
        token: "t".repeat(43),
        text_digest: Some([7; 32]),
    })
}

fn catch_up() -> Notice {
    notice(NoticeBody::MailboxCatchUp { up_to: 41 })
}

#[test]
fn the_wake_key_signs_both_kinds_and_a_wake_leaves_room_for_text() {
    let key = wake_key(1);
    assert_eq!(key.verifying_key().len(), VERIFYING_KEY_LEN);
    for n in [wake(), catch_up()] {
        let bytes = sign(&n, &key).unwrap();
        assert_eq!(
            Notice::open(&bytes, &key.verifying_key(), "device-b1", NOW),
            Ok(n.clone())
        );
        assert_eq!(bytes.len() - n.signed_part().unwrap().len(), SIGNATURE_LEN);
    }
    // RFC 8291 leaves 3993 bytes; the ML-KEM-768 seal takes 1088 and its AEAD 16 + 2 of header.
    let room = 3993 - 1106 - sign(&wake(), &key).unwrap().len();
    assert!(room >= 230 - 32, "{room} bytes left for text");
}

#[test]
fn another_servers_wake_key_is_refused() {
    let bytes = sign(&catch_up(), &wake_key(2)).unwrap();
    assert_eq!(
        Notice::open(&bytes, &wake_key(1).verifying_key(), "device-b1", NOW),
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

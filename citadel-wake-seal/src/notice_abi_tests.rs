//! What the service worker reads: `wake_open_notice` gives a signed notice's JSON, and an unsigned
//! or forged one only a refusal.

use crate::notice_abi::wake_open_notice;
use citadel_wake_notice::{Notice, NoticeBody, WakeKind, NOTICE_CONTEXT, SIGNATURE_LEN};
use ml_dsa::{Keypair, MlDsa44, Seed, SigningKey};

const NOW: u64 = 1_800_000_000_000;
const DEVICE: &str = "0123456789abcdef0123456789abcdef";
const BAD_SIGNATURE: i32 = -8;

fn key(n: u8) -> SigningKey<MlDsa44> {
    SigningKey::<MlDsa44>::from_seed(&Seed::from([n; 32]))
}

fn vk() -> Vec<u8> {
    key(1).verifying_key().encode().as_slice().to_vec()
}

fn signed(n: u8, notice: &Notice) -> Vec<u8> {
    notice
        .sign(|m| {
            let s = key(n).expanded_key().sign_deterministic(m, NOTICE_CONTEXT);
            Ok(s.map_err(|_| "sign".to_string())?
                .encode()
                .as_slice()
                .to_vec())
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

/// What the export returns for `bytes`: the JSON, or the refusal code.
fn opened(bytes: &[u8]) -> Result<String, i32> {
    let (vk, mut out) = (vk(), vec![0u8; 4096]);
    let n = unsafe {
        wake_open_notice(
            vk.as_ptr(),
            vk.len(),
            bytes.as_ptr(),
            bytes.len(),
            DEVICE.as_ptr(),
            DEVICE.len(),
            NOW as f64,
            out.as_mut_ptr(),
            out.len(),
        )
    };
    if n < 0 {
        return Err(n);
    }
    Ok(String::from_utf8(out[..n as usize].to_vec()).unwrap())
}

#[test]
fn a_signed_notice_reads_as_json_with_every_number_a_string() {
    let json = opened(&signed(1, &catch_up())).unwrap();
    assert!(json.contains("\"kind\":\"MailboxCatchUp\""), "{json}");
    assert!(json.contains("\"upTo\":\"18446744073709551614\""), "{json}");
    let json = opened(&signed(1, &wake())).unwrap();
    assert!(json.contains("\"kind\":\"Call\""), "{json}");
    assert!(
        json.contains("\"senderName\":\"Alice \\\"Al\\\" Liddell\\u000a\""),
        "{json}"
    );
    assert!(json.contains("\"hasText\":true"), "{json}");
}

#[test]
fn an_unsigned_or_forged_notice_gives_no_json() {
    for n in [catch_up(), wake()] {
        let mut unsigned = n.signed_part().unwrap();
        unsigned.extend(vec![0; SIGNATURE_LEN]);
        assert_eq!(opened(&unsigned), Err(BAD_SIGNATURE));
        assert_eq!(opened(&signed(2, &n)), Err(BAD_SIGNATURE));
    }
}

#[test]
fn a_catch_up_and_a_wake_fit_one_push_beside_the_seal() {
    // RFC 8291 leaves 3993 bytes of plaintext; the seal adds its overhead.
    for n in [catch_up(), wake()] {
        assert!(signed(1, &n).len() + crate::OVERHEAD <= 3993);
    }
}

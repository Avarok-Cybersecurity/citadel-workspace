//! Signed notices for the service worker's tests (citadel-workspaces
//! src/lib/push/__tests__/fixtures/signed-notices.json): one of each kind the worker must accept
//! and one of each it must refuse. ML-DSA signing here is deterministic, so the file is reproduced
//! byte for byte (`examples/notice_fixtures.rs` writes it, `tests/fixtures_are_fresh.rs` checks).

use citadel_wake_notice::{Notice, NoticeBody, WakeKind, NOTICE_CONTEXT, SIGNATURE_LEN};
use ml_dsa::{Keypair, MlDsa44, Seed, SigningKey};

pub const FIXTURE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../citadel-workspaces/src/lib/push/__tests__/fixtures/signed-notices.json"
);
const DEVICE: &str = "0123456789abcdef0123456789abcdef";
const OTHER_DEVICE: &str = "fedcba9876543210fedcba9876543210";
/// 2100-01-01: live for as long as these tests run.
const LIVE_UNTIL: u64 = 4_102_444_800_000;
/// 2023-11-14, so ISSUED + 1 is long expired.
const ISSUED: u64 = 1_700_000_000_000;

fn key(n: u8) -> SigningKey<MlDsa44> {
    SigningKey::<MlDsa44>::from_seed(&Seed::from([n; 32]))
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
        .expect("signs")
}

fn notice(device: &str, expires_at_ms: u64, body: NoticeBody) -> Notice {
    Notice {
        issued_at_ms: ISSUED,
        expires_at_ms,
        server: "acme.example".into(),
        account: "bob".into(),
        device_id: device.into(),
        body,
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The fixture file's text.
pub fn fixture() -> String {
    let catch_up =
        |device, expires| notice(device, expires, NoticeBody::MailboxCatchUp { up_to: 7 });
    let wake = notice(
        DEVICE,
        LIVE_UNTIL,
        NoticeBody::Wake {
            kind: WakeKind::Call,
            sender: "alice".into(),
            sender_name: "Alice Liddell".into(),
            token: "t".repeat(43),
            text_digest: None,
        },
    );
    let mut unsigned = catch_up(DEVICE, LIVE_UNTIL).signed_part().expect("encodes");
    unsigned.extend(vec![0; SIGNATURE_LEN]);
    let fields = [
        (
            "verifyingKey",
            hex(key(1).verifying_key().encode().as_slice()),
        ),
        ("deviceId", DEVICE.to_string()),
        ("otherDeviceId", OTHER_DEVICE.to_string()),
        ("catchUp", hex(&signed(1, &catch_up(DEVICE, LIVE_UNTIL)))),
        ("wake", hex(&signed(1, &wake))),
        ("forged", hex(&signed(2, &catch_up(DEVICE, LIVE_UNTIL)))),
        ("unsigned", hex(&unsigned)),
        (
            "otherDevice",
            hex(&signed(1, &catch_up(OTHER_DEVICE, LIVE_UNTIL))),
        ),
        ("expired", hex(&signed(1, &catch_up(DEVICE, ISSUED + 1)))),
    ];
    let body: Vec<String> = fields
        .iter()
        .map(|(k, v)| format!("  \"{k}\": \"{v}\""))
        .collect();
    format!("{{\n{}\n}}\n", body.join(",\n"))
}

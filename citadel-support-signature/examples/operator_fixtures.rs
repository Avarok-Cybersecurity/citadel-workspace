//! Writes the signed operator requests deploy/tenant-worker/test/operator*.test.mjs check through
//! the real verifier, all made at one fixed instant with a fixed test key (never a real one):
//!
//!   cargo run -p citadel-support-signature --example operator_fixtures -- <out.json>
//!
//! Rerun it when the format changes; the tests fail until the fixtures match the verifier.

use citadel_support_signature::{
    AdminAction, AdminRequest, AdminSigningKey, OperatorAction, OperatorRequest,
    OperatorSigningKey, RequestSigningKey, SignedRequest, SupportAction, SupportRequest,
    SupportSigningKey, NONCE_LEN, OPERATOR_DOMAIN, SEED_LEN,
};

// Fixed: the fixtures are reproducible, and the keys sign nothing real. OTHER_SEED is the support
// and admin fixtures' key: a key the control plane trusts for something else.
const SEED: [u8; SEED_LEN] = [0x0b; SEED_LEN];
const OTHER_SEED: [u8; SEED_LEN] = [0x5e; SEED_LEN];
const NOW_MS: u64 = 1_800_000_000_000;
const LIFETIME_MS: u64 = 60_000;
const AUDIENCE: &str = "work.avarok.net";

fn request(action: OperatorAction, nonce: u8, made_at: u64, audience: &str) -> OperatorRequest {
    OperatorRequest::new(audience, action, &[nonce; NONCE_LEN], made_at, LIFETIME_MS)
        .expect("a valid lifetime")
}

fn body(signed: &SignedRequest) -> String {
    serde_json::to_string(signed).expect("serialises")
}

fn main() {
    let out = std::env::args()
        .nth(1)
        .expect("usage: operator_fixtures <out.json>");
    let key = OperatorSigningKey::from_seed(&SEED);
    let sign = |action, nonce| body(&key.sign(&request(action, nonce, NOW_MS, AUDIENCE)));
    let tampered = {
        let mut signed = key.sign(&request(OperatorAction::ReadSnapshot, 20, NOW_MS, AUDIENCE));
        signed.payload = signed.payload.replace("read_snapshot", "fetch_live");
        body(&signed)
    };
    let unknown_action = {
        let payload =
            serde_json::to_string(&request(OperatorAction::ReadSnapshot, 21, NOW_MS, AUDIENCE))
                .expect("serialises")
                .replace("read_snapshot", "list_grants");
        body(&RequestSigningKey::from_seed(&SEED).seal_text(OPERATOR_DOMAIN, &payload))
    };
    let support = SupportRequest::new(
        AUDIENCE,
        SupportAction::ListGrants,
        &[22; NONCE_LEN],
        NOW_MS,
        LIFETIME_MS,
    )
    .expect("a valid lifetime");
    let admin = AdminRequest::new(
        AUDIENCE,
        AdminAction::ListCoupons,
        &[23; NONCE_LEN],
        NOW_MS,
        LIFETIME_MS,
    )
    .expect("a valid lifetime");
    let mut requests = serde_json::Map::new();
    let mut put = |name: &str, value: String| {
        requests.insert(name.to_string(), value.into());
    };
    for n in 1..=4u8 {
        put(
            &format!("read_snapshot_{n}"),
            sign(OperatorAction::ReadSnapshot, n),
        );
        put(
            &format!("fetch_live_{n}"),
            sign(OperatorAction::FetchLive, 10 + n),
        );
    }
    put(
        "expired",
        body(&key.sign(&request(
            OperatorAction::ReadSnapshot,
            24,
            NOW_MS - LIFETIME_MS,
            AUDIENCE,
        ))),
    );
    put("tampered", tampered);
    put("unknown_action", unknown_action);
    put(
        "other_audience",
        body(&key.sign(&request(
            OperatorAction::ReadSnapshot,
            25,
            NOW_MS,
            "staging.avarok.net",
        ))),
    );
    put(
        "wrong_key",
        body(&OperatorSigningKey::from_seed(&OTHER_SEED).sign(&request(
            OperatorAction::ReadSnapshot,
            26,
            NOW_MS,
            AUDIENCE,
        ))),
    );
    put(
        "support_domain_same_key",
        body(&SupportSigningKey::from_seed(&SEED).sign(&support)),
    );
    put(
        "admin_domain_same_key",
        body(&AdminSigningKey::from_seed(&SEED).sign(&admin)),
    );
    let fixtures = serde_json::json!({
        "generated_by": "cargo run -p citadel-support-signature --example operator_fixtures",
        "now_ms": NOW_MS,
        "lifetime_ms": LIFETIME_MS,
        "audience": AUDIENCE,
        "public_key": key.public_key_hex(),
        "requests": requests,
    });
    let text = serde_json::to_string_pretty(&fixtures).expect("serialises") + "\n";
    std::fs::write(&out, text).unwrap_or_else(|e| panic!("{out}: {e}"));
    println!("wrote {out}");
}

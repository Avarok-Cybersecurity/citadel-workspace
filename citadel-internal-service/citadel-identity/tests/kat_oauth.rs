//! pq-oauth known answers (`docs/contracts/pq-oauth/formats.md`): `tests/contracts/pq-oauth/kat.json`
//! holds, from fixed seeds, the PKCE pair, a signed ID token, the pairwise subject, a PQ-DPoP proof
//! and a client assertion, byte for byte, plus the `must_fail` tokens and the cross-role vectors.
//! The library verifies the same file natively and in wasm, so both ends read one set of bytes.
//!
//! Regenerate (only when the contract changes): `CITADEL_OAUTH_KAT_WRITE=1 cargo test --test kat_oauth`.
//! Control: drop the signature check in `verify_id_token` → the `challenge signature as a token`
//! case verifies and `the_token_verifies_and_every_must_fail_token_is_refused` goes red. (The
//! `wrong key` case is refused by three layers, kid, exact header and signature, so no single
//! one of them is discriminated here; the unit tests name each.)

use citadel_identity::oauth::*;
use citadel_identity::{
    base64url_decode, base64url_encode, canonical_domain, verify_server_challenge, ServerKey,
};
use serde_json::{json, Value};
use std::path::PathBuf;

const SERVER_SEED: [u8; 32] = [0x11; 32];
const FORGER_SEED: [u8; 32] = [0x22; 32];
const DPOP_SEED: [u8; 32] = [0x33; 32];
const CLIENT_SEED: [u8; 32] = [0x44; 32];
const ISS: &str = "stealth.work.avarok.net";
const CLIENT: &str = "cwa_pq-oauth_default_app00";
const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const NONCE: &str = "bm9uY2Utbm9uY2Utbm9uY2U";
const NOW: u64 = 1_800_000_000;
const RT: &str = "cwr_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

fn path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/contracts/pq-oauth/kat.json")
}

fn claims(key: &ServerKey) -> IdClaims {
    IdClaims {
        iss: ISS.into(),
        aud: CLIENT.into(),
        sub: key.pairwise_subject("alice", CLIENT).unwrap(),
        iat: NOW,
        exp: NOW + ID_TTL_S,
        auth_time: NOW - 20,
        nonce: NONCE.into(),
        grants: [Grant::Profile, Grant::Renew].into_iter().collect(),
        gid: "grant-1".into(),
        name: Some("Alice Example".into()),
        preferred_username: Some("alice".into()),
        citadel_idfp: None,
    }
}

fn computed() -> Value {
    let key = ServerKey::from_seed(&SERVER_SEED);
    let forger = ServerKey::from_seed(&FORGER_SEED);
    let token = key.sign_id_token(&claims(&key)).unwrap();
    let mut expired = claims(&key);
    expired.exp = NOW - DPOP_SKEW_S - 1; // past the verifier's 60 s skew
    let input = token.rsplit_once('.').unwrap().0;
    let domain = canonical_domain(ISS).unwrap();
    let challenge_sig = key.sign_challenge(&domain, 7, &[9u8; 32]);
    let dpop = AppKey::dpop(&DPOP_SEED);
    let client = AppKey::client(&CLIENT_SEED);
    let htu = endpoint(&domain, TOKEN_PATH);
    json!({
        "server_seed_hex": hex(&SERVER_SEED),
        "server_pk_b64url": key.public_key().to_base64url(),
        "issuer": ISS, "client_id": CLIENT, "now_s": NOW, "nonce": NONCE,
        "pkce": { "verifier": VERIFIER, "challenge": code_challenge(VERIFIER).unwrap() },
        "subject": { "user_id": "alice", "sub": key.pairwise_subject("alice", CLIENT).unwrap() },
        "id_token": token,
        "must_fail": [
            { "case": "wrong key", "token": forger.sign_id_token(&claims(&key)).unwrap() },
            { "case": "expired", "token": key.sign_id_token(&expired).unwrap() },
            { "case": "alg none", "token": format!("{}.{}.", base64url_encode(br#"{"alg":"none","typ":"citadel-id+jwt"}"#), input.split_once('.').unwrap().1) },
            { "case": "challenge signature as a token", "token": format!("{input}.{}", base64url_encode(&challenge_sig)) },
        ],
        "cross_role": { "challenge_cid": 7, "challenge_nonce_hex": hex(&[9u8; 32]),
                        "token_signature_b64url": token.rsplit_once('.').unwrap().1 },
        "dpop": { "seed_hex": hex(&DPOP_SEED), "pk_b64url": dpop.public_key().to_base64url(),
                  "htu": htu, "refresh_token": RT, "iat": NOW, "jti_hex": hex(&[5u8; 16]),
                  "proof": dpop.dpop_proof(&htu, RT, NOW, &[5u8; 16]).unwrap() },
        "client_assertion": { "seed_hex": hex(&CLIENT_SEED), "pk_b64url": client.public_key().to_base64url(),
                  "endpoint": htu, "iat": NOW, "jti_hex": hex(&[6u8; 16]),
                  "assertion": client.client_assertion(CLIENT, &htu, NOW, &[6u8; 16]).unwrap() },
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn stored() -> Value {
    if std::env::var_os("CITADEL_OAUTH_KAT_WRITE").is_some() {
        let text = serde_json::to_string_pretty(&computed()).unwrap() + "\n";
        std::fs::write(path(), text).unwrap();
    }
    serde_json::from_slice(&std::fs::read(path()).unwrap()).unwrap()
}

#[test]
fn every_value_is_recomputed_byte_for_byte() {
    assert_eq!(stored(), computed());
}

fn expect() -> IdTokenExpect<'static> {
    IdTokenExpect {
        issuer: ISS,
        client_id: CLIENT,
        nonce: Some(NONCE),
        clock_skew_s: 60,
    }
}

#[test]
fn the_token_verifies_and_every_must_fail_token_is_refused() {
    let k = stored();
    let pk = citadel_identity::MlDsa65Pk::from_base64url(k["server_pk_b64url"].as_str().unwrap())
        .unwrap();
    verify_id_token(k["id_token"].as_str().unwrap(), &pk, &expect(), NOW).unwrap();
    for case in k["must_fail"].as_array().unwrap() {
        let token = case["token"].as_str().unwrap();
        assert!(
            verify_id_token(token, &pk, &expect(), NOW).is_err(),
            "{}",
            case["case"]
        );
    }
}

#[test]
fn a_token_signature_is_no_challenge_answer() {
    let k = stored();
    let key = ServerKey::from_seed(&SERVER_SEED);
    let sig =
        base64url_decode(k["cross_role"]["token_signature_b64url"].as_str().unwrap()).unwrap();
    let domain = canonical_domain(ISS).unwrap();
    assert!(verify_server_challenge(key.public_key(), &domain, 7, &[9u8; 32], &sig).is_err());
}

#[test]
fn the_proofs_verify_under_their_published_keys() {
    let k = stored();
    let d = &k["dpop"];
    let pk = citadel_identity::MlDsa65Pk::from_base64url(d["pk_b64url"].as_str().unwrap()).unwrap();
    verify_dpop_proof(
        &pk,
        d["proof"].as_str().unwrap(),
        d["htu"].as_str().unwrap(),
        RT,
        NOW,
        DPOP_SKEW_S,
    )
    .unwrap();
    let c = &k["client_assertion"];
    let pk = citadel_identity::MlDsa65Pk::from_base64url(c["pk_b64url"].as_str().unwrap()).unwrap();
    verify_client_assertion(
        &pk,
        c["assertion"].as_str().unwrap(),
        CLIENT,
        c["endpoint"].as_str().unwrap(),
        NOW,
        DPOP_SKEW_S,
    )
    .unwrap();
}

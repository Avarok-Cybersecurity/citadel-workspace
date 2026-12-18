use super::*;
use crate::{
    admin_signed_message, AdminAction, AdminRequest, AdminSigningKey, SupportAction,
    SupportRequest, SupportSigningKey, MAX_LIFETIME_MS,
};

// Fixed seeds: the tests need a reproducible key pair, never a real one.
const SEED: [u8; SEED_LEN] = [0x0b; SEED_LEN];
const OTHER_SEED: [u8; SEED_LEN] = [0x0c; SEED_LEN];
const NONCE: [u8; NONCE_LEN] = [0xab; NONCE_LEN];
const AUDIENCE: &str = "work.avarok.net";
const NOW: u64 = 1_800_000_000_000;

fn key() -> OperatorSigningKey {
    OperatorSigningKey::from_seed(&SEED)
}

fn request(action: OperatorAction) -> OperatorRequest {
    OperatorRequest::new(AUDIENCE, action, &NONCE, NOW, 60_000).expect("a valid lifetime")
}

#[test]
fn both_actions_signed_verify_and_round_trip() {
    for action in [OperatorAction::ReadSnapshot, OperatorAction::FetchLive] {
        let signed = key().sign(&request(action.clone()));
        let verified =
            verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW + 1).expect("verifies");
        assert_eq!(verified.action, action);
        assert_eq!(verified.nonce, hex::encode(NONCE));
        assert_eq!(verified.expires_at_ms, NOW + 60_000);
    }
}

#[test]
fn actions_are_plain_snake_case_strings_and_nothing_else_parses() {
    let signed = key().sign(&request(OperatorAction::FetchLive));
    assert!(
        signed.payload.contains(r#""action":"fetch_live""#),
        "{}",
        signed.payload
    );
    let foreign = signed.payload.replace("fetch_live", "fetch_telemetry");
    let resealed = RequestSigningKey::from_seed(&SEED).seal_text(OPERATOR_DOMAIN, &foreign);
    let refusal = verify_operator(&key().public_key_hex(), &resealed, AUDIENCE, NOW).unwrap_err();
    assert!(
        matches!(refusal, Refusal::MalformedRequest(_)),
        "{refusal:?}"
    );
}

#[test]
fn another_keys_signature_does_not_verify() {
    let signed =
        OperatorSigningKey::from_seed(&OTHER_SEED).sign(&request(OperatorAction::ReadSnapshot));
    let refusal = verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW).unwrap_err();
    assert_eq!(refusal, Refusal::Invalid);
}

#[test]
fn a_support_or_admin_signature_by_the_same_key_is_never_an_operator_one() {
    let support = SupportSigningKey::from_seed(&SEED).sign(
        &SupportRequest::new(AUDIENCE, SupportAction::ListGrants, &NONCE, NOW, 60_000).unwrap(),
    );
    let admin = AdminSigningKey::from_seed(&SEED)
        .sign(&AdminRequest::new(AUDIENCE, AdminAction::ListCoupons, &NONCE, NOW, 60_000).unwrap());
    for signed in [support, admin] {
        let refusal = verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW).unwrap_err();
        assert_eq!(refusal, Refusal::Invalid);
    }
    // And the reverse: an operator signature is not an admin one.
    let operator = key().sign(&request(OperatorAction::ReadSnapshot));
    assert_ne!(
        operator_signed_message(&operator.payload),
        admin_signed_message(&operator.payload)
    );
    assert!(crate::verify_admin(&key().public_key_hex(), &operator, AUDIENCE, NOW).is_err());
    assert!(crate::verify(&key().public_key_hex(), &operator, AUDIENCE, NOW).is_err());
}

#[test]
fn a_changed_payload_does_not_verify() {
    let mut signed = key().sign(&request(OperatorAction::ReadSnapshot));
    signed.payload = signed.payload.replace("read_snapshot", "fetch_live");
    let refusal = verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW).unwrap_err();
    assert_eq!(refusal, Refusal::Invalid);
}

#[test]
fn another_control_planes_request_is_refused() {
    let signed = key().sign(&request(OperatorAction::ReadSnapshot));
    let refusal =
        verify_operator(&key().public_key_hex(), &signed, "staging.avarok.net", NOW).unwrap_err();
    assert_eq!(refusal, Refusal::WrongAudience);
}

#[test]
fn expired_at_its_expiry_and_valid_one_millisecond_before() {
    let signed = key().sign(&request(OperatorAction::ReadSnapshot));
    let public = key().public_key_hex();
    assert!(verify_operator(&public, &signed, AUDIENCE, NOW + 59_999).is_ok());
    assert_eq!(
        verify_operator(&public, &signed, AUDIENCE, NOW + 60_000).unwrap_err(),
        Refusal::Expired
    );
}

#[test]
fn a_lifetime_past_the_limit_is_neither_made_nor_accepted() {
    assert!(OperatorRequest::new(
        AUDIENCE,
        OperatorAction::ReadSnapshot,
        &NONCE,
        NOW,
        MAX_LIFETIME_MS + 1
    )
    .is_err());
    let longest = OperatorRequest::new(
        AUDIENCE,
        OperatorAction::ReadSnapshot,
        &NONCE,
        NOW,
        MAX_LIFETIME_MS,
    )
    .unwrap();
    let signed = key().sign(&longest);
    assert!(verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW).is_ok());
    let refusal = verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW - 1).unwrap_err();
    assert_eq!(refusal, Refusal::LifetimeTooLong);
}

#[test]
fn an_unknown_field_is_refused() {
    let payload = serde_json::to_string(&request(OperatorAction::ReadSnapshot)).unwrap();
    let extra = payload.replacen('{', r#"{"tenant":"acme","#, 1);
    let signed = RequestSigningKey::from_seed(&SEED).seal_text(OPERATOR_DOMAIN, &extra);
    let refusal = verify_operator(&key().public_key_hex(), &signed, AUDIENCE, NOW).unwrap_err();
    assert!(
        matches!(refusal, Refusal::MalformedRequest(_)),
        "{refusal:?}"
    );
}

#[test]
fn the_public_key_is_the_secrets_length() {
    assert_eq!(key().public_key_hex().len(), 3904);
}

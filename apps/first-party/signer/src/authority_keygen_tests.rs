//! The sealed seed opens only with the organisation's private key, to a seed whose public key is
//! the one published, and nothing published contains the seed.
use crate::authority_keygen::{parse_org_public_key, seal_new_authority_key};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use citadel_app_signature::AppSigningKey;
use crypto_box::aead::OsRng;
use crypto_box::SecretKey;

#[test]
fn the_sealed_seed_opens_with_the_organisation_key_to_the_published_public_key() {
    let org = SecretKey::generate(&mut OsRng);
    let org_public = STANDARD.encode(org.public_key().as_bytes());
    let sealed =
        seal_new_authority_key(&parse_org_public_key(&org_public).unwrap(), &mut OsRng).unwrap();
    let seed_hex = String::from_utf8(
        org.unseal(&STANDARD.decode(&sealed.encrypted_value).unwrap())
            .unwrap(),
    )
    .unwrap();
    let key = AppSigningKey::from_seed_hex(&seed_hex).unwrap();
    assert_eq!(key.public_key_hex(), sealed.public_key);
    assert!(!sealed.public_key.contains(&seed_hex) && !sealed.encrypted_value.contains(&seed_hex));
    assert!(!sealed.fingerprint.contains(&seed_hex[..16]));
}

#[test]
fn another_key_cannot_open_the_sealed_seed() {
    let org = SecretKey::generate(&mut OsRng);
    let stranger = SecretKey::generate(&mut OsRng);
    let sealed = seal_new_authority_key(&org.public_key(), &mut OsRng).unwrap();
    let bytes = STANDARD.decode(&sealed.encrypted_value).unwrap();
    assert!(stranger.unseal(&bytes).is_err());
    assert!(org.unseal(&bytes).is_ok());
}

#[test]
fn every_run_draws_a_new_key() {
    let org = SecretKey::generate(&mut OsRng);
    let a = seal_new_authority_key(&org.public_key(), &mut OsRng).unwrap();
    let b = seal_new_authority_key(&org.public_key(), &mut OsRng).unwrap();
    assert_ne!(a.public_key, b.public_key);
}

#[test]
fn an_organisation_key_that_is_not_32_bytes_of_base64_is_refused() {
    assert!(parse_org_public_key("not base64!").is_err());
    assert!(parse_org_public_key(&STANDARD.encode([1u8; 31])).is_err());
    assert!(parse_org_public_key(&STANDARD.encode([1u8; 32])).is_ok());
}

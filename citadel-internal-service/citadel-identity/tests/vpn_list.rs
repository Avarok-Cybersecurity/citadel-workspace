//! The VPN list purpose of the server key: its signature verifies only as a list signature, only
//! over the bytes signed, and only under the server's own key.
#![cfg(feature = "vpn")]

use citadel_identity::{
    canonical_domain, verify_server_challenge, verify_vpn_list, ServerKey, SignatureError,
};

const SEED: [u8; 32] = [7; 32];
const LIST: &[u8] = b"a list's bytes, exactly as sent";

#[test]
fn a_list_signature_verifies_under_the_servers_key() {
    let key = ServerKey::from_seed(&SEED);
    let sig = key.sign_vpn_list(LIST);
    assert_eq!(verify_vpn_list(key.public_key(), LIST, &sig), Ok(()));
}

#[test]
fn a_tampered_list_or_signature_is_refused() {
    let key = ServerKey::from_seed(&SEED);
    let sig = key.sign_vpn_list(LIST);
    let mut list = LIST.to_vec();
    list[0] ^= 1;
    assert_eq!(
        verify_vpn_list(key.public_key(), &list, &sig),
        Err(SignatureError::Invalid)
    );
    let mut forged = sig.clone();
    forged[100] ^= 1;
    assert!(verify_vpn_list(key.public_key(), LIST, &forged).is_err());
    let other = ServerKey::from_seed(&[8; 32]);
    assert_eq!(
        verify_vpn_list(other.public_key(), LIST, &sig),
        Err(SignatureError::Invalid),
        "another server's key"
    );
}

#[test]
fn no_signature_of_another_purpose_is_a_list_signature_and_none_of_a_lists_is_theirs() {
    let key = ServerKey::from_seed(&SEED);
    let domain = canonical_domain("example.com").unwrap();
    let nonce = [3u8; 32];
    let challenge = key.sign_challenge(&domain, 42, &nonce);
    let challenge_body = citadel_identity::challenge_message(&domain, 42, &nonce);
    // The challenge answer, offered as a list signature over the challenge's own bytes.
    assert_eq!(
        verify_vpn_list(key.public_key(), &challenge_body, &challenge),
        Err(SignatureError::Invalid)
    );
    // And a list signature offered as a challenge answer over the same nonce.
    let list_sig = key.sign_vpn_list(&nonce);
    assert!(verify_server_challenge(key.public_key(), &domain, 42, &nonce, &list_sig).is_err());
    // A raw signature over the list bytes without the list's domain is not one either.
    let raw = key.sign_vpn_list(&citadel_identity::vpn_list_message(LIST));
    assert_eq!(
        verify_vpn_list(key.public_key(), LIST, &raw),
        Err(SignatureError::Invalid)
    );
}

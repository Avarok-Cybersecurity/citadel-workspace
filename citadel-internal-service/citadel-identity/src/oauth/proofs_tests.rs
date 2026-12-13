use super::*;

const HTU: &str = "https://acme.work.avarok.net/.citadel/oauth/token";
const RT: &str = "cwr_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

#[test]
fn a_dpop_proof_verifies_under_its_key_only() {
    let key = AppKey::dpop(&[1u8; 32]);
    let proof = key.dpop_proof(HTU, RT, 1_800_000_000, &[5u8; 16]).unwrap();
    let opened = verify_dpop_proof(key.public_key(), &proof, HTU, RT, 1_800_000_010, 60).unwrap();
    assert_eq!(opened.jti, [5u8; 16]);
    let thief = AppKey::dpop(&[2u8; 32]);
    assert_eq!(
        verify_dpop_proof(thief.public_key(), &proof, HTU, RT, 1_800_000_010, 60),
        Err(ProofError::BadSignature)
    );
}

#[test]
fn a_dpop_proof_is_bound_to_its_token_endpoint_and_time() {
    let key = AppKey::dpop(&[1u8; 32]);
    let proof = key.dpop_proof(HTU, RT, 1_800_000_000, &[5u8; 16]).unwrap();
    let other_rt = "cwr_BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    assert_eq!(
        verify_dpop_proof(key.public_key(), &proof, HTU, other_rt, 1_800_000_000, 60),
        Err(ProofError::BadSignature)
    );
    let other_htu = "https://evil.work.avarok.net/.citadel/oauth/token";
    assert!(verify_dpop_proof(key.public_key(), &proof, other_htu, RT, 1_800_000_000, 60).is_err());
    assert!(matches!(
        verify_dpop_proof(key.public_key(), &proof, HTU, RT, 1_800_000_061, 60),
        Err(ProofError::OutOfWindow { .. })
    ));
}

#[test]
fn roles_do_not_cross() {
    let seed = [7u8; 32];
    let dpop = AppKey::dpop(&seed);
    let client = AppKey::client(&seed);
    assert_ne!(dpop.public_key(), client.public_key());
    // The same fields signed as an assertion are not a DPoP proof, even under one key.
    let assertion = dpop
        .client_assertion(HTU, RT, 1_800_000_000, &[5u8; 16])
        .unwrap();
    assert!(verify_dpop_proof(dpop.public_key(), &assertion, HTU, RT, 1_800_000_000, 60).is_err());
}

#[test]
fn a_client_assertion_verifies_for_its_client_and_endpoint() {
    let key = AppKey::client(&[9u8; 32]);
    let a = key
        .client_assertion("cwa_aaaaaaaaaaaaaaaaaaaaaa", HTU, 1_800_000_000, &[1u8; 16])
        .unwrap();
    verify_client_assertion(
        key.public_key(),
        &a,
        "cwa_aaaaaaaaaaaaaaaaaaaaaa",
        HTU,
        1_800_000_000,
        60,
    )
    .unwrap();
    assert!(verify_client_assertion(
        key.public_key(),
        &a,
        "cwa_bbbbbbbbbbbbbbbbbbbbbb",
        HTU,
        1_800_000_000,
        60
    )
    .is_err());
}

#[test]
fn truncated_or_padded_blobs_are_malformed() {
    let key = AppKey::dpop(&[1u8; 32]);
    let proof = key.dpop_proof(HTU, RT, 1_800_000_000, &[5u8; 16]).unwrap();
    assert!(matches!(
        open_proof(&proof[..proof.len() - 4]),
        Err(ProofError::Malformed(_))
    ));
    assert!(matches!(
        open_proof(&format!("{proof}AAAA")),
        Err(ProofError::Malformed(_))
    ));
}

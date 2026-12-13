use super::*;
use crate::{canonical_domain, verify_server_challenge};

const ISS: &str = "acme.work.avarok.net";
const CLIENT: &str = "cwa_aaaaaaaaaaaaaaaaaaaaaa";
const NOW: u64 = 1_800_000_000;

fn claims() -> IdClaims {
    IdClaims {
        iss: ISS.into(),
        aud: CLIENT.into(),
        sub: "c3Vi".into(),
        iat: NOW,
        exp: NOW + 600,
        auth_time: NOW - 5,
        nonce: "bm9uY2Utbm9uY2Utbm9uY2U".into(),
        grants: [Grant::Profile].into_iter().collect(),
        gid: "g1".into(),
        name: Some("Alice".into()),
        preferred_username: Some("alice".into()),
        citadel_idfp: None,
    }
}

fn expect() -> IdTokenExpect<'static> {
    IdTokenExpect {
        issuer: ISS,
        client_id: CLIENT,
        nonce: Some("bm9uY2Utbm9uY2Utbm9uY2U"),
        clock_skew_s: 30,
    }
}

fn key() -> ServerKey {
    ServerKey::from_seed(&[11u8; 32])
}

#[test]
fn a_signed_token_verifies_and_reads_back_its_claims() {
    let key = key();
    let token = key.sign_id_token(&claims()).unwrap();
    assert!(token.starts_with("eyJ"));
    assert_eq!(
        verify_id_token(&token, key.public_key(), &expect(), NOW + 10),
        Ok(claims())
    );
}

#[test]
fn a_forged_or_tampered_token_is_refused() {
    let key = key();
    let token = key.sign_id_token(&claims()).unwrap();
    let forger = ServerKey::from_seed(&[12u8; 32]);
    let forged = forger.sign_id_token(&claims()).unwrap();
    assert_eq!(
        verify_id_token(&forged, key.public_key(), &expect(), NOW),
        Err(IdTokenError::WrongKey)
    );
    // The forger's claims under the real key's header: the signature is what fails.
    let (head, rest) = token.split_once('.').unwrap();
    let forged_tail = forged.split_once('.').unwrap().1;
    let spliced = format!("{head}.{forged_tail}");
    assert_eq!(
        verify_id_token(&spliced, key.public_key(), &expect(), NOW),
        Err(IdTokenError::BadSignature)
    );
    let mut bad_claims = claims();
    bad_claims.grants.insert(Grant::MembersRead);
    let body = base64url_encode(serde_json::to_string(&bad_claims).unwrap().as_bytes());
    let sig = rest.split_once('.').unwrap().1;
    let widened = format!("{head}.{body}.{sig}");
    assert_eq!(
        verify_id_token(&widened, key.public_key(), &expect(), NOW),
        Err(IdTokenError::BadSignature)
    );
}

#[test]
fn any_other_alg_or_typ_is_refused() {
    let key = key();
    let token = key.sign_id_token(&claims()).unwrap();
    let rest = token.split_once('.').unwrap().1;
    let kid = fingerprint(key.public_key());
    for header in [
        format!(r#"{{"alg":"none","typ":"citadel-id+jwt","kid":"{kid}"}}"#),
        format!(r#"{{"alg":"ES256","typ":"citadel-id+jwt","kid":"{kid}"}}"#),
        format!(r#"{{"alg":"ML-DSA-65","typ":"JWT","kid":"{kid}"}}"#),
        format!(r#"{{"alg":"ML-DSA-65","typ":"citadel-id+jwt","kid":"{kid}","x":1}}"#),
        format!(r#"{{"typ":"citadel-id+jwt","alg":"ML-DSA-65","kid":"{kid}"}}"#),
    ] {
        let swapped = format!("{}.{rest}", base64url_encode(header.as_bytes()));
        assert_eq!(
            verify_id_token(&swapped, key.public_key(), &expect(), NOW),
            Err(IdTokenError::WrongHeader),
            "{header}"
        );
    }
}

#[test]
fn issuer_audience_time_and_nonce_are_each_checked() {
    let key = key();
    let token = key.sign_id_token(&claims()).unwrap();
    let pk = key.public_key();
    let mut e = expect();
    e.issuer = "other.work.avarok.net";
    assert_eq!(
        verify_id_token(&token, pk, &e, NOW),
        Err(IdTokenError::WrongIssuer)
    );
    let mut e = expect();
    e.client_id = "cwa_bbbbbbbbbbbbbbbbbbbbbb";
    assert_eq!(
        verify_id_token(&token, pk, &e, NOW),
        Err(IdTokenError::WrongAudience)
    );
    assert_eq!(
        verify_id_token(&token, pk, &expect(), NOW + 630),
        Err(IdTokenError::Expired)
    );
    assert!(verify_id_token(&token, pk, &expect(), NOW + 629).is_ok());
    assert_eq!(
        verify_id_token(&token, pk, &expect(), NOW - 31),
        Err(IdTokenError::NotYetValid)
    );
    let mut e = expect();
    e.nonce = Some("b3RoZXItbm9uY2Utb3RoZXI");
    assert_eq!(
        verify_id_token(&token, pk, &e, NOW),
        Err(IdTokenError::WrongNonce)
    );
    let mut e = expect();
    e.nonce = None;
    assert!(verify_id_token(&token, pk, &e, NOW).is_ok());
}

/// Formats §6: no signature this key makes in one role is accepted in another.
#[test]
fn cross_role_signatures_are_refused_both_ways() {
    let key = key();
    let domain = canonical_domain(ISS).unwrap();
    let nonce = [3u8; 32];
    let challenge_sig = key.sign_challenge(&domain, 42, &nonce);
    let token = key.sign_id_token(&claims()).unwrap();
    let input = token.rsplit_once('.').unwrap().0;
    let as_token = format!("{input}.{}", base64url_encode(&challenge_sig));
    assert_eq!(
        verify_id_token(&as_token, key.public_key(), &expect(), NOW),
        Err(IdTokenError::BadSignature)
    );
    let token_sig = base64url_decode(token.rsplit_once('.').unwrap().1).unwrap();
    assert!(verify_server_challenge(key.public_key(), &domain, 42, &nonce, &token_sig).is_err());
}

#[test]
fn a_huge_or_misshapen_token_is_malformed_before_any_work() {
    let pk = key().public_key().clone();
    let huge = "a".repeat(MAX_ID_TOKEN_BYTES + 1);
    assert!(matches!(
        verify_id_token(&huge, &pk, &expect(), NOW),
        Err(IdTokenError::Malformed(_))
    ));
    assert!(matches!(
        verify_id_token("a.b", &pk, &expect(), NOW),
        Err(IdTokenError::Malformed(_))
    ));
    assert!(matches!(
        verify_id_token("a.b.c.d", &pk, &expect(), NOW),
        Err(IdTokenError::Malformed(_))
    ));
    assert!(!is_signing_input("citadel-x\u{0}eyJ.a"));
}

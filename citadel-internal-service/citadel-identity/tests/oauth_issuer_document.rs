//! pq-oauth §1: an ID token's key comes from the issuer's own document. A former domain serves
//! the document to sign-in clients, but never names an issuer.
//!
//! Control: drop the canonical-domain check in `oauth::issuer_document` →
//! `a_former_domain_never_names_an_issuer` goes red.

mod common;

use citadel_identity::oauth::issuer_document;
use citadel_identity::*;
use common::{former_domain, main_domain, NOW, SERVER_SEED};

fn served(key: &ServerKey) -> Vec<u8> {
    let doc = WellKnownCitadel {
        v: 1,
        canonical_domain: main_domain(),
        citadel_wss: None,
        server_key: key.public_key().clone(),
        former_domains: vec![former_domain()],
        issued_at_s: NOW,
    };
    key.sign_well_known(&doc).unwrap()
}

#[test]
fn the_issuers_own_document_gives_its_key() {
    let key = ServerKey::from_seed(&SERVER_SEED);
    assert_eq!(
        &issuer_document(&served(&key), &main_domain())
            .unwrap()
            .server_key,
        key.public_key()
    );
    assert_eq!(WELL_KNOWN_PATH, "/.well-known/citadel");
}

#[test]
fn a_former_domain_never_names_an_issuer() {
    let key = ServerKey::from_seed(&SERVER_SEED);
    assert!(matches!(
        issuer_document(&served(&key), &former_domain()),
        Err(WellKnownError::NotThisServer { .. })
    ));
}

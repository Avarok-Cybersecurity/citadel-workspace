//! Every row of the group table (pq_tls.rs, docs/plans/aws-lc-rs.md §5.1) as an in-memory
//! handshake: the group two ends agree, or that they are refused.
//!
//! Controls: add `NamedGroup::X25519` to `OURS_LISTENER` → the classical client is admitted and
//! `a_classical_client_is_refused_everywhere` fails; drop `MLKEM768` from `OUTBOUND` → our client
//! agrees the hybrid with our listener and the first test fails; drop `X25519` from
//! `BROWSER_WEBTRANSPORT` → a browser's WebTransport session is refused.

use std::sync::Arc;

use rustls::crypto::aws_lc_rs::{default_provider, kx_group};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName};
use rustls::{ClientConfig, ClientConnection, NamedGroup, RootCertStore, ServerConnection};

use super::*;

const NAME: &str = "localhost";

fn certificate(key: SelfSignedKey) -> (CertificateDer<'static>, PrivateKeyDer<'static>) {
    let (cert, key) = self_signed(vec![NAME.into()], key).unwrap();
    (
        CertificateDer::from(cert),
        PrivateKeyDer::try_from(key).unwrap(),
    )
}

fn client(provider: Arc<CryptoProvider>, trusts: &CertificateDer<'static>) -> ClientConfig {
    let mut roots = RootCertStore::empty();
    roots.add(trusts.clone()).unwrap();
    ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth()
}

/// A browser, or anything else that offers only `groups`.
fn offering(groups: Vec<&'static dyn rustls::crypto::SupportedKxGroup>) -> Arc<CryptoProvider> {
    Arc::new(CryptoProvider {
        kx_groups: groups,
        ..default_provider()
    })
}

fn classical() -> Arc<CryptoProvider> {
    offering(vec![
        kx_group::X25519,
        kx_group::SECP256R1,
        kx_group::SECP384R1,
    ])
}

/// The group a client on `client_provider` and a listener on `server_provider` agree.
fn agree(
    client_provider: Arc<CryptoProvider>,
    server_provider: Arc<CryptoProvider>,
    key: SelfSignedKey,
) -> Result<NamedGroup, rustls::Error> {
    let (cert, key) = certificate(key);
    let server = server_config(server_provider, vec![cert.clone()], key)?;
    let mut c = ClientConnection::new(
        Arc::new(client(client_provider, &cert)),
        ServerName::try_from(NAME).unwrap(),
    )?;
    let mut s = ServerConnection::new(Arc::new(server))?;
    while c.is_handshaking() || s.is_handshaking() {
        let mut to_server = Vec::new();
        while c.wants_write() {
            c.write_tls(&mut to_server).unwrap();
        }
        let mut rest = &to_server[..];
        while !rest.is_empty() {
            s.read_tls(&mut rest).unwrap();
            s.process_new_packets()?;
        }
        let mut to_client = Vec::new();
        while s.wants_write() {
            s.write_tls(&mut to_client).unwrap();
        }
        let mut rest = &to_client[..];
        while !rest.is_empty() {
            c.read_tls(&mut rest).unwrap();
            c.process_new_packets()?;
        }
        if to_server.is_empty() && to_client.is_empty() {
            panic!("neither end has anything to send and the handshake is unfinished");
        }
    }
    Ok(c.negotiated_key_exchange_group().unwrap().name())
}

#[test]
fn our_client_and_our_listener_agree_pure_ml_kem() {
    for listener in [ours_listener(), browser_webtransport()] {
        assert_eq!(
            agree(outbound(), listener, SelfSignedKey::MlDsa65).unwrap(),
            NamedGroup::MLKEM768
        );
    }
}

#[test]
fn our_client_agrees_the_hybrid_with_a_peer_that_has_only_the_hybrid() {
    // Cloudflare: X25519MLKEM768 and no pure ML-KEM. A HelloRetryRequest moves our client there.
    assert_eq!(
        agree(outbound(), hybrid_only(), SelfSignedKey::EcdsaP256).unwrap(),
        NamedGroup::X25519MLKEM768
    );
}

#[test]
fn a_browser_reaches_a_webtransport_listener_and_the_loopback_over_the_hybrid() {
    let browser = || offering(vec![kx_group::X25519MLKEM768, kx_group::X25519]);
    for listener in [browser_webtransport(), hybrid_only()] {
        assert_eq!(
            agree(browser(), listener, SelfSignedKey::EcdsaP256).unwrap(),
            NamedGroup::X25519MLKEM768
        );
    }
}

#[test]
fn a_listener_only_our_clients_reach_refuses_the_hybrid() {
    let browser = offering(vec![kx_group::X25519MLKEM768]);
    assert!(agree(browser, ours_listener(), SelfSignedKey::MlDsa65).is_err());
}

#[test]
fn a_classical_client_is_refused_everywhere() {
    let listeners = [
        ("ours", ours_listener()),
        ("browser-facing", hybrid_only()),
        ("p2p", p2p()),
    ];
    for (what, listener) in listeners {
        let refused = agree(classical(), listener, SelfSignedKey::EcdsaP256);
        assert!(refused.is_err(), "{what}: agreed {refused:?}");
    }
}

/// What a browser's WebTransport session offers (Chromium 147): it agrees X25519 there, and only
/// there.
#[test]
fn a_browser_s_webtransport_session_agrees_x25519_with_a_webtransport_listener_alone() {
    let session = || {
        offering(vec![
            kx_group::X25519,
            kx_group::SECP256R1,
            kx_group::SECP384R1,
        ])
    };
    assert_eq!(
        agree(session(), browser_webtransport(), SelfSignedKey::EcdsaP256).unwrap(),
        NamedGroup::X25519
    );
    for listener in [ours_listener(), hybrid_only(), p2p()] {
        assert!(agree(session(), listener, SelfSignedKey::EcdsaP256).is_err());
    }
}

#[test]
fn our_client_refuses_a_classical_listener() {
    assert!(agree(outbound(), classical(), SelfSignedKey::EcdsaP256).is_err());
}

/// [`THIRD_PARTY`] is the one list allowed classical groups, and it still prefers the hybrid.
#[test]
fn third_party_https_prefers_the_hybrid() {
    assert_eq!(THIRD_PARTY[0], NamedGroup::X25519MLKEM768);
    assert_eq!(group_names(&third_party()), THIRD_PARTY);
}

/// What every HTTPS client to a third party is built on: the third-party groups, whatever process
/// default is or is not installed.
#[test]
fn a_third_party_client_carries_its_own_groups() {
    let client = third_party_client().unwrap();
    assert_eq!(group_names(client.crypto_provider()), THIRD_PARTY);
}

#[test]
fn no_list_of_ours_but_the_browser_webtransport_one_holds_a_classical_group() {
    let lists = [OUTBOUND, OURS_LISTENER, HYBRID_ONLY, P2P];
    for list in lists {
        for group in list {
            assert!(
                matches!(
                    group,
                    NamedGroup::MLKEM768 | NamedGroup::MLKEM1024 | NamedGroup::X25519MLKEM768
                ),
                "{group:?} is not post-quantum"
            );
        }
    }
    let classical: Vec<_> = BROWSER_WEBTRANSPORT
        .iter()
        .filter(|g| !OURS_LISTENER.contains(g) && **g != NamedGroup::X25519MLKEM768)
        .collect();
    assert_eq!(
        classical,
        [&NamedGroup::X25519],
        "the browser list's classical groups"
    );
}

#[test]
fn a_p2p_pair_agrees_pure_ml_kem_over_ml_dsa() {
    assert_eq!(
        agree(p2p(), p2p(), SelfSignedKey::MlDsa65).unwrap(),
        NamedGroup::MLKEM768
    );
}

#[test]
fn the_self_signed_certificates_carry_the_keys_they_name() {
    let (ml_dsa, _) = certificate(SelfSignedKey::MlDsa65);
    let (ecdsa, _) = certificate(SelfSignedKey::EcdsaP256);
    // id-ml-dsa-65 (2.16.840.1.101.3.4.3.18) and id-ecPublicKey (1.2.840.10045.2.1), DER-encoded.
    let ml_dsa_65 = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12];
    let ec_public_key = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
    let holds = |der: &[u8], oid: &[u8]| der.windows(oid.len()).any(|w| w == oid);
    assert!(holds(&ml_dsa, &ml_dsa_65) && !holds(&ml_dsa, &ec_public_key));
    assert!(holds(&ecdsa, &ec_public_key) && !holds(&ecdsa, &ml_dsa_65));
}

#[test]
fn a_verifier_that_checks_no_chain_still_advertises_ml_dsa() {
    assert!(verify_schemes(&outbound()).contains(&rustls::SignatureScheme::ML_DSA_65));
}

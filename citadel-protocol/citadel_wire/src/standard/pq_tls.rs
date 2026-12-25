//! The key-exchange groups, providers and self-signed certificates of every TLS connection
//! Citadel makes: one place, so no config picks its groups by accident (docs/plans/aws-lc-rs.md).
//!
//! Post-quantum only, on aws-lc-rs. rustls's server agrees the first group in the *client's*
//! list that it also has, so a client's list decides what is agreed and a listener's list decides
//! what it admits:
//!
//! - a Citadel client ([`outbound`]) offers pure ML-KEM-768 first and the hybrid X25519MLKEM768
//!   second: a Citadel listener agrees the pure group, and Cloudflare, which has only the hybrid,
//!   asks for it with a HelloRetryRequest;
//! - a listener only Citadel clients reach ([`ours_listener`]) admits pure ML-KEM alone;
//! - a WebTransport listener a browser may also reach ([`browser_webtransport`]: the SDK's, the
//!   agent's loopback, the relays' edge) admits the hybrid and X25519 as well. A browser's
//!   WebTransport session offers no post-quantum group at all (Chromium 147 offers X25519, P-256
//!   and P-384 there, while its TCP TLS and plain HTTP/3 offer X25519MLKEM768), so X25519 is what
//!   it agrees; a Citadel client offers pure ML-KEM first and still agrees it;
//! - an end whose other end is a browser or Cloudflare ([`hybrid_only`]: the agent's loopback, its
//!   control plane) offers and admits the hybrid alone;
//! - both ends of a P2P QUIC connection use [`p2p`]: pure ML-KEM, ML-DSA certificates.
//!
//! No other list of ours holds a classical group, so an end that offers only classical groups is
//! refused everywhere else. The other exception is [`third_party`], the process default a node installs for HTTPS to hosts
//! that are neither ours nor Cloudflare (release feeds, siteverify): hybrid first, then the
//! classical groups such a host may only have (the plan's Q8, open).

use std::sync::Arc;

use rustls::crypto::aws_lc_rs::{default_provider, kx_group};
use rustls::crypto::{CryptoProvider, SupportedKxGroup};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::{NamedGroup, SignatureScheme};

/// What a client of ours offers, in order.
pub const OUTBOUND: &[NamedGroup] = &[NamedGroup::MLKEM768, NamedGroup::X25519MLKEM768];
/// What a listener only our clients reach admits.
pub const OURS_LISTENER: &[NamedGroup] = &[NamedGroup::MLKEM768, NamedGroup::MLKEM1024];
/// What a WebTransport listener browsers may also reach admits: post-quantum, and X25519 for a
/// browser's WebTransport session, which offers nothing else of ours.
pub const BROWSER_WEBTRANSPORT: &[NamedGroup] = &[
    NamedGroup::MLKEM768,
    NamedGroup::MLKEM1024,
    NamedGroup::X25519MLKEM768,
    NamedGroup::X25519,
];
/// What an end only browsers (or Cloudflare) reach admits.
pub const HYBRID_ONLY: &[NamedGroup] = &[NamedGroup::X25519MLKEM768];

/// What HTTPS to a host that is neither ours nor Cloudflare offers: the hybrid first, then the
/// classical groups.
pub const THIRD_PARTY: &[NamedGroup] = &[
    NamedGroup::X25519MLKEM768,
    NamedGroup::X25519,
    NamedGroup::secp256r1,
    NamedGroup::secp384r1,
];

/// What both ends of a P2P QUIC connection offer and admit. Every peer a node takes part with is
/// at `PQ_TRANSPORT_SINCE` or later (the version gate's oldest admitted version), so there is no
/// older suite to fall back to.
pub const P2P: &[NamedGroup] = &[NamedGroup::MLKEM768];

/// aws-lc-rs's provider with exactly `groups`, in that order. Private: only the lists above
/// reach it, each of which names groups aws-lc-rs provides.
fn provider(groups: &[NamedGroup]) -> Arc<CryptoProvider> {
    Arc::new(CryptoProvider {
        kx_groups: groups.iter().map(|name| group(*name)).collect(),
        ..default_provider()
    })
}

fn group(name: NamedGroup) -> &'static dyn SupportedKxGroup {
    match name {
        NamedGroup::MLKEM768 => kx_group::MLKEM768,
        NamedGroup::MLKEM1024 => kx_group::MLKEM1024,
        NamedGroup::X25519MLKEM768 => kx_group::X25519MLKEM768,
        NamedGroup::X25519 => kx_group::X25519,
        NamedGroup::secp256r1 => kx_group::SECP256R1,
        NamedGroup::secp384r1 => kx_group::SECP384R1,
        other => unreachable!("{other:?} is in no list of this module"),
    }
}

/// The provider of a client of ours.
pub fn outbound() -> Arc<CryptoProvider> {
    provider(OUTBOUND)
}

/// The provider of a listener only our clients reach.
pub fn ours_listener() -> Arc<CryptoProvider> {
    provider(OURS_LISTENER)
}

/// The provider of a WebTransport listener browsers may also reach.
pub fn browser_webtransport() -> Arc<CryptoProvider> {
    provider(BROWSER_WEBTRANSPORT)
}

/// The provider of an end only browsers or Cloudflare reach.
pub fn hybrid_only() -> Arc<CryptoProvider> {
    provider(HYBRID_ONLY)
}

/// The process default: what only HTTPS to third-party hosts uses.
pub fn third_party() -> Arc<CryptoProvider> {
    provider(THIRD_PARTY)
}

/// An HTTPS client config for third-party hosts: [`third_party`]'s groups and Mozilla's roots
/// (no platform store to differ by host). Every reqwest or ureq client to such a host is built on
/// it, so none depends on a process default having been installed.
pub fn third_party_client() -> Result<rustls::ClientConfig, rustls::Error> {
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    Ok(rustls::ClientConfig::builder_with_provider(third_party())
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots)
        .with_no_client_auth())
}

/// The provider both ends of a P2P QUIC connection use.
pub fn p2p() -> Arc<CryptoProvider> {
    provider(P2P)
}

/// The groups `provider` offers, in order.
pub fn group_names(provider: &CryptoProvider) -> Vec<NamedGroup> {
    provider.kx_groups.iter().map(|g| g.name()).collect()
}

/// The signature schemes `provider` verifies: what a verifier that checks no certificate chain
/// still advertises, so a peer signing with ML-DSA finds its scheme.
pub fn verify_schemes(provider: &CryptoProvider) -> Vec<SignatureScheme> {
    provider
        .signature_verification_algorithms
        .supported_schemes()
}

/// A TLS 1.3 server config on `provider`, presenting `chain` with `key`.
pub fn server_config(
    provider: Arc<CryptoProvider>,
    chain: Vec<CertificateDer<'static>>,
    key: PrivateKeyDer<'static>,
) -> Result<rustls::ServerConfig, rustls::Error> {
    rustls::ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])?
        .with_no_client_auth()
        .with_single_cert(chain, key)
}

/// The kind of key a self-signed certificate carries.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum SelfSignedKey {
    /// ML-DSA-65: every certificate only Citadel ends verify.
    MlDsa65,
    /// ECDSA P-256: the only key a page's `serverCertificateHashes` accepts.
    EcdsaP256,
}

/// A self-signed certificate for `names` and its PKCS#8 key, both DER.
pub fn self_signed(
    names: Vec<String>,
    key: SelfSignedKey,
) -> Result<(Vec<u8>, Vec<u8>), anyhow::Error> {
    let alg = match key {
        SelfSignedKey::MlDsa65 => &rcgen::PKCS_ML_DSA_65,
        SelfSignedKey::EcdsaP256 => &rcgen::PKCS_ECDSA_P256_SHA256,
    };
    let key_pair = rcgen::KeyPair::generate_for(alg)?;
    let cert = rcgen::CertificateParams::new(names)?.self_signed(&key_pair)?;
    Ok((cert.der().as_ref().to_vec(), key_pair.serialize_der()))
}

#[cfg(test)]
#[path = "pq_tls_tests.rs"]
mod tests;

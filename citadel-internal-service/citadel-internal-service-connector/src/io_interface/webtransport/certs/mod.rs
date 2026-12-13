//! The loopback certificate: minted on this device, pinned by the page by hash, rotated with an
//! overlap (schedule.rs), kept in memory and in the agent's data directory (store.rs), and
//! published to the listener by the driver (driver.rs).
//!
//! ECDSA P-256 and at most two weeks long, because that is what browsers accept for
//! `serverCertificateHashes`. The key never leaves the device and nothing is shared between
//! devices, so there is nothing anyone could revoke for everyone.
//!
//! This outer TLS is transport only, on loopback: everything Citadel sends over it is protected
//! by Citadel's own ML-KEM/ML-DSA session cryptography. It is the second documented exception to
//! the post-quantum-only rule, beside the Web Push wrapper.

pub mod driver;
pub mod schedule;
pub mod store;

use std::time::Duration;
use wtransport::tls::self_signed::time::OffsetDateTime;
use wtransport::tls::{Certificate, CertificateChain, PrivateKey};
use wtransport::Identity;

/// One minted certificate and its key, as kept on disk and in memory. A successor is minted ahead
/// of time and dated to start at its switch (schedule.rs).
#[derive(Clone, PartialEq, Eq)]
pub struct StoredCert {
    /// When it is meant to start being served (Unix seconds); its validity starts
    /// `schedule::BACKDATE` earlier.
    pub starts_unix: u64,
    pub cert_der: Vec<u8>,
    /// PKCS#8. Never logged: `Debug` below leaves it out.
    pub key_der: Vec<u8>,
}

impl std::fmt::Debug for StoredCert {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredCert")
            .field("starts_unix", &self.starts_unix)
            .field("hash", &hex(&self.hash()))
            .finish_non_exhaustive()
    }
}

/// SHA-256 of the DER certificate: what the page passes as `serverCertificateHashes`.
pub type CertHash = [u8; 32];

pub fn hex(hash: &CertHash) -> String {
    hash.iter().map(|b| format!("{b:02x}")).collect()
}

impl StoredCert {
    /// Mint a self-signed P-256 certificate for `127.0.0.1`, valid from `BACKDATE` before
    /// `starts_unix` for `VALIDITY`. `starts_unix` may be in the future: a successor's is.
    pub fn mint(starts_unix: u64) -> Result<Self, String> {
        let starts = OffsetDateTime::from_unix_timestamp(starts_unix as i64)
            .map_err(|e| format!("cannot mint a certificate starting at {starts_unix}: {e}"))?;
        let not_before = starts - duration(schedule::BACKDATE);
        let identity = Identity::self_signed_builder()
            .subject_alt_names(["127.0.0.1"])
            .validity_period(not_before, not_before + duration(schedule::VALIDITY))
            .build()
            .map_err(|e| format!("cannot mint the loopback certificate: {e}"))?;
        Ok(Self {
            starts_unix,
            cert_der: identity.certificate_chain().as_slice()[0].der().to_vec(),
            key_der: identity.private_key().secret_der().to_vec(),
        })
    }

    pub fn hash(&self) -> CertHash {
        use sha2::Digest;
        sha2::Sha256::digest(&self.cert_der).into()
    }

    /// The identity the listener serves; fails for bytes that are not a certificate.
    pub fn identity(&self) -> Result<Identity, String> {
        let cert = Certificate::from_der(self.cert_der.clone())
            .map_err(|e| format!("the stored loopback certificate is not valid DER: {e}"))?;
        Ok(Identity::new(
            CertificateChain::single(cert),
            PrivateKey::from_der_pkcs8(self.key_der.clone()),
        ))
    }
}

fn duration(d: Duration) -> wtransport::tls::self_signed::time::Duration {
    wtransport::tls::self_signed::time::Duration::seconds(d.as_secs() as i64)
}

/// What the listener serves and what every live page is told: the served certificate and its
/// successor's hash. There is always a successor (schedule.rs).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServedCerts {
    pub served: StoredCert,
    pub next: CertHash,
}

impl ServedCerts {
    /// Served first, then next: the order the announcement carries.
    pub fn hashes(&self) -> Vec<CertHash> {
        vec![self.served.hash(), self.next]
    }
}

//! The operator key's rules (operator_key.rs): what it signs verifies as an operator read for
//! this deployment and nothing else, and which key files the agent starts with.

use super::*;
use citadel_support_signature::{
    verify, verify_admin, verify_operator, SignedOperatorRequest, MAX_LIFETIME_MS,
};

const SEED: [u8; 32] = [0x2a; 32];
const NONCE: [u8; NONCE_LEN] = [0x11; NONCE_LEN];
const NOW: u64 = 1_800_000_000_000;

fn seed_hex() -> String {
    SEED.iter().map(|b| format!("{b:02x}")).collect()
}

fn suffix() -> TenantHostSuffix {
    TenantHostSuffix::parse(".work.avarok.net").unwrap()
}

fn signed(read: OperatorRead) -> SignedOperatorRequest {
    let key = OperatorSigningKey::from_seed(&SEED);
    serde_json::from_str(&signed_body(
        &key,
        control_host(&suffix()),
        read,
        &NONCE,
        NOW,
    ))
    .unwrap()
}

#[test]
fn the_control_host_is_the_suffix_without_its_dot() {
    assert_eq!(control_host(&suffix()), "work.avarok.net");
}

#[test]
fn each_read_is_signed_for_its_route_and_this_deployment_for_one_minute() {
    let public = OperatorSigningKey::from_seed(&SEED).public_key_hex();
    for (read, action, path) in [
        (
            OperatorRead::Snapshot,
            OperatorAction::ReadSnapshot,
            "/api/operator/snapshot",
        ),
        (
            OperatorRead::FetchNew,
            OperatorAction::FetchLive,
            "/api/operator/fetch",
        ),
    ] {
        let request = verify_operator(&public, &signed(read), "work.avarok.net", NOW).unwrap();
        assert_eq!(request.action, action);
        assert_eq!(request.expires_at_ms, NOW + 60_000);
        const { assert!(60_000 < MAX_LIFETIME_MS) };
        assert_eq!(path_of(read), path);
        let elsewhere = verify_operator(&public, &signed(read), "staging.avarok.net", NOW);
        assert!(elsewhere.is_err());
    }
}

#[test]
fn what_it_signs_is_never_a_support_or_admin_request() {
    let public = OperatorSigningKey::from_seed(&SEED).public_key_hex();
    assert!(verify(
        &public,
        &signed(OperatorRead::Snapshot),
        "work.avarok.net",
        NOW
    )
    .is_err());
    assert!(verify_admin(
        &public,
        &signed(OperatorRead::Snapshot),
        "work.avarok.net",
        NOW
    )
    .is_err());
}

#[cfg(unix)]
mod key_files {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn dir_with(mode: Option<u32>, contents: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        if let Some(mode) = mode {
            let path = dir.path().join(KEY_FILE);
            std::fs::write(&path, contents).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
        }
        dir
    }

    fn reads(dir: &tempfile::TempDir) -> Result<Option<Arc<dyn OperatorReads>>, String> {
        let backend = BackendType::Filesystem(dir.path().to_str().unwrap().to_string());
        reads_for(&backend, &suffix())
    }

    #[test]
    fn no_key_file_is_no_operator_and_not_an_error() {
        assert!(reads(&dir_with(None, "")).unwrap().is_none());
        assert!(reads_for(&BackendType::InMemory, &suffix())
            .unwrap()
            .is_none());
    }

    #[test]
    fn a_private_well_formed_key_is_loaded() {
        let dir = dir_with(Some(0o600), &format!("{}\n", seed_hex()));
        assert!(reads(&dir).unwrap().is_some());
    }

    #[test]
    fn a_key_others_may_read_is_refused_without_saying_the_key() {
        for mode in [0o640, 0o604, 0o644] {
            let dir = dir_with(Some(mode), &seed_hex());
            let err = reads(&dir).err().expect("refused");
            assert!(err.contains("chmod 600"), "{err}");
            assert!(!err.contains(&seed_hex()));
        }
    }

    #[test]
    fn a_malformed_key_is_refused_without_echoing_it() {
        let dir = dir_with(Some(0o600), "not-a-seed-at-all");
        let err = reads(&dir).err().expect("refused");
        assert!(!err.contains("not-a-seed-at-all"), "{err}");
    }

    #[test]
    fn a_symlink_is_refused() {
        let dir = dir_with(None, "");
        let target = dir.path().join("elsewhere");
        std::fs::write(&target, seed_hex()).unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o600)).unwrap();
        std::os::unix::fs::symlink(&target, dir.path().join(KEY_FILE)).unwrap();
        assert!(reads(&dir)
            .err()
            .expect("refused")
            .contains("not a plain file"));
    }
}

/// The signed read over a real TLS connection to a control plane on loopback, through the same
/// reqwest client `reads_for` builds: only the trusted roots differ (a certificate made here, not
/// the web PKI's).
///
/// Control: make agent_tls.rs's `post_quantum_only` offer `kx_group::X25519` → the first sees
/// X25519, and the classical control plane is sent the read.
mod over_tls {
    use super::*;
    use crate::agent_tls::post_quantum_client;
    use crate::tls_test_support::{
        certificate, classical_only, post_quantum_capable, ring_only, server, NAME,
    };
    use rustls::crypto::CryptoProvider;
    use rustls::{NamedGroup, RootCertStore};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::task::JoinHandle;
    use tokio_rustls::TlsAcceptor;

    /// A control plane answering one request with `{}`: its port, the roots that trust it, and
    /// the group its handshake agreed (None when no handshake completed).
    async fn control_plane(
        provider: Arc<CryptoProvider>,
    ) -> (u16, RootCertStore, JoinHandle<Option<NamedGroup>>) {
        let (cert, key, roots) = certificate();
        let acceptor = TlsAcceptor::from(Arc::new(server(provider, cert, key)));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let served = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.ok()?;
            let mut tls = acceptor.accept(tcp).await.ok()?;
            let group = tls
                .get_ref()
                .1
                .negotiated_key_exchange_group()
                .map(|g| g.name());
            let mut request = [0u8; 16 * 1024];
            let _ = tls.read(&mut request).await;
            let answer = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\
                          content-length: 2\r\nconnection: close\r\n\r\n{}";
            tls.write_all(answer.as_bytes()).await.ok()?;
            let _ = tls.shutdown().await;
            group
        });
        (port, roots, served)
    }

    fn reads(port: u16, roots: RootCertStore) -> KeyedReads {
        let host = format!("{NAME}:{port}");
        KeyedReads::new(
            OperatorSigningKey::from_seed(&SEED),
            host,
            post_quantum_client(roots).unwrap(),
        )
        .unwrap()
    }

    #[tokio::test]
    async fn the_signed_read_reaches_the_control_plane_over_x25519mlkem768() {
        let (port, roots, served) = control_plane(post_quantum_capable()).await;
        let answer = reads(port, roots)
            .read(OperatorRead::Snapshot)
            .await
            .unwrap();
        assert_eq!((answer.status, answer.body.as_str()), (200, "{}"));
        assert_eq!(served.await.unwrap(), Some(NamedGroup::X25519MLKEM768));
    }

    #[tokio::test]
    async fn a_control_plane_without_ml_kem_is_never_sent_the_read() {
        for provider in [classical_only(), ring_only()] {
            let (port, roots, served) = control_plane(provider).await;
            let refused = reads(port, roots).read(OperatorRead::FetchNew).await;
            assert!(
                matches!(refused, Err(OperatorStatsRefusal::Unreachable)),
                "{:?}",
                refused.map(|a| a.status)
            );
            assert_eq!(served.await.unwrap(), None, "no handshake completed");
        }
    }
}

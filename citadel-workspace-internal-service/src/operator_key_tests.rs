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
        assert!(60_000 < MAX_LIFETIME_MS);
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

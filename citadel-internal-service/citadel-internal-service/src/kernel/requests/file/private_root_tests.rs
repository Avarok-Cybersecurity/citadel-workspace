//! The private directory browser uploads are staged under (private_root.rs).

#[test]
fn classify_root_flags_symlinks_and_accepts_private_dirs() {
    use super::{classify_root, RootState};

    let (base, _guard) = isolated_sweep_root("classify");
    std::fs::create_dir_all(&base).expect("create classify base");

    // Absent path.
    let absent = base.join("does-not-exist");
    assert!(matches!(classify_root(&absent), RootState::Absent));

    // A real private directory is Safe.
    let real = base.join("real");
    std::fs::create_dir_all(&real).expect("create real dir");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&real, std::fs::Permissions::from_mode(0o700))
            .expect("chmod 0700");
    }
    assert!(matches!(classify_root(&real), RootState::Safe));

    // A symlink (even pointing at a valid dir) is rejected.
    #[cfg(unix)]
    {
        let link = base.join("link");
        std::os::unix::fs::symlink(&real, &link).expect("create symlink");
        assert!(matches!(classify_root(&link), RootState::Unsafe(_)));
    }
}

#[cfg(unix)]
#[test]
fn classify_root_rejects_nonprivate_dir() {
    use super::{classify_root, RootState};
    use std::os::unix::fs::PermissionsExt;

    let (base, _guard) = isolated_sweep_root("classify_perms");
    std::fs::create_dir_all(&base).expect("create perms base");

    // Every non-private mode is rejected: world-writable (tamper) AND
    // merely group/other-READABLE (would expose plaintext uploads).
    for mode in [0o777, 0o755, 0o750, 0o705, 0o770] {
        let dir = base.join(format!("mode_{mode:o}"));
        std::fs::create_dir_all(&dir).expect("create dir");
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(mode)).expect("chmod");
        assert!(
            matches!(classify_root(&dir), RootState::Unsafe(_)),
            "mode {mode:o} should be rejected as non-private"
        );
    }

    // 0700 is the only accepted mode.
    let private = base.join("private");
    std::fs::create_dir_all(&private).expect("create private dir");
    std::fs::set_permissions(&private, std::fs::Permissions::from_mode(0o700)).expect("chmod");
    assert!(matches!(classify_root(&private), RootState::Safe));
}

/// A symlink planted at the root path between classify and create must
/// not be traversed: `ensure_private_root` uses an exclusive create, so
/// it fails closed rather than writing through the attacker's symlink.
#[cfg(unix)]
#[test]
fn ensure_private_root_refuses_planted_symlink() {
    use super::ensure_private_root;

    let (base, _guard) = isolated_sweep_root("ensure_symlink");
    std::fs::create_dir_all(&base).expect("create base");
    let target = base.join("target");
    std::fs::create_dir_all(&target).expect("create target");

    // Attacker plants a symlink where the root would be created.
    let root = base.join("root");
    std::os::unix::fs::symlink(&target, &root).expect("plant symlink");

    let err = ensure_private_root(&root).expect_err("must refuse symlinked root");
    assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
}

/// A symlinked sweep root must be left untouched — the sweep must not
/// follow it and delete through to the symlink target.
#[cfg(unix)]
#[test]
fn sweep_refuses_symlinked_root() {
    use super::sweep_browser_transfers_in;
    use web_time::Duration;

    let (base, _guard) = isolated_sweep_root("sweep_symlink");
    std::fs::create_dir_all(&base).expect("create base");

    // `target` stands in for an unrelated directory the attacker wants
    // deleted; it contains a stale entry the sweep would otherwise remove.
    let target = base.join("target");
    let victim = target.join("00000000-0000-0000-0000-000000000000");
    std::fs::create_dir_all(&victim).expect("create victim dir");

    let link = base.join("link");
    std::os::unix::fs::symlink(&target, &link).expect("create symlink root");

    // Sweep the symlinked root with ZERO max-age (everything is "stale").
    sweep_browser_transfers_in(&link, Duration::ZERO);

    assert!(
        victim.exists(),
        "sweep followed a symlinked root and deleted through it"
    );
}

/// `browser_transfer_root_bytes` must sum payload files across per-request
/// subdirs (the input to the aggregate disk-cap guard). Uses tiny files so
/// the test itself doesn't allocate near the cap.
#[test]
fn root_bytes_sums_payload_files_across_request_dirs() {
    let (root, _guard) = isolated_private_root("root_bytes");
    assert_eq!(
        super::browser_transfer_root_bytes(&root),
        0,
        "empty root is 0"
    );

    let d1 = root.join("req1");
    std::fs::create_dir_all(&d1).unwrap();
    std::fs::write(d1.join("a.bin"), vec![0u8; 100]).unwrap();
    let d2 = root.join("req2");
    std::fs::create_dir_all(&d2).unwrap();
    std::fs::write(d2.join("b.bin"), vec![0u8; 50]).unwrap();

    assert_eq!(super::browser_transfer_root_bytes(&root), 150);
}

/// Fresh request dirs younger than `max_age` must survive a sweep,
/// otherwise the sweep would race in-flight uploads.
#[test]
fn sweep_preserves_fresh_request_dirs() {
    use super::sweep_browser_transfers_in;
    use web_time::Duration;

    let (root, _guard) = isolated_private_root("preserves_fresh");

    let fresh = root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&fresh).expect("create fresh request dir");
    std::fs::write(fresh.join("payload.bin"), b"fresh").expect("seed fresh payload");

    // A 60-minute threshold ensures the just-created dir is well
    // under the staleness cutoff regardless of CI clock skew.
    sweep_browser_transfers_in(&root, Duration::from_secs(3600));

    assert!(
        fresh.exists(),
        "sweep removed a fresh request dir it should have kept: {fresh:?}"
    );
}

/// Stale request dirs (older than `max_age`) must be removed —
/// this is the actual job of the sweep. Deterministic because
/// the threshold is `Duration::ZERO`, so everything counts as stale.
#[test]
fn sweep_removes_stale_request_dirs() {
    use super::sweep_browser_transfers_in;
    use web_time::Duration;

    let (root, _guard) = isolated_private_root("removes_stale");

    let stale = root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&stale).expect("create stale request dir");
    std::fs::write(stale.join("payload.bin"), b"stale").expect("seed stale payload");

    // `Duration::ZERO` makes every entry exceed the threshold
    // immediately, so the sweep MUST remove the dir.
    sweep_browser_transfers_in(&root, Duration::ZERO);

    assert!(
        !stale.exists(),
        "sweep failed to remove a stale request dir: {stale:?}"
    );
}

/// Missing root is the first-boot state. Sweep must not panic or
/// create the directory itself, even when called against an
/// absent path. Deterministic because the isolated root is
/// guaranteed absent (uuid).
#[test]
fn sweep_is_a_noop_when_root_is_absent() {
    use super::sweep_browser_transfers_in;
    use web_time::Duration;

    let (root, _guard) = isolated_sweep_root("absent_root");
    // Deliberately do NOT create `root` — it's the missing-root
    // case we want to exercise.
    assert!(!root.exists(), "isolated root unexpectedly already exists");

    sweep_browser_transfers_in(&root, Duration::from_secs(3600));

    assert!(
        !root.exists(),
        "sweep should not create the root dir on its own: {root:?}"
    );
}

/// Helper: build an isolated sweep root under `$TMPDIR` so each
/// test owns its directory and parallel cargo-test threads can't
/// step on each other. Returns `(root_path, _cleanup_guard)` —
/// when the guard drops the directory is best-effort removed.
fn isolated_sweep_root(label: &str) -> (std::path::PathBuf, IsolatedRootGuard) {
    let root = std::env::temp_dir().join(format!(
        "citadel-browser-transfers-test-{}-{}",
        label,
        uuid::Uuid::new_v4()
    ));
    (root.clone(), IsolatedRootGuard(root))
}

/// Like `isolated_sweep_root` but eagerly creates the root as a private
/// `0700` directory, matching what production creates — required now that
/// `classify_root` rejects any non-private root.
fn isolated_private_root(label: &str) -> (std::path::PathBuf, IsolatedRootGuard) {
    let (root, guard) = isolated_sweep_root(label);
    super::create_private_dir_exclusive(&root).expect("create private isolated root");
    (root, guard)
}

struct IsolatedRootGuard(std::path::PathBuf);
impl Drop for IsolatedRootGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

//! The directory browser uploads are staged under on the installed agent: private, never reached
//! through a link, and swept at start.

use super::transfer_root::BrowserTransferRoot;
use super::upload::TEMP_FILE_TTL;
use citadel_sdk::logging::{info, warn};
use std::path::Path;
use web_time::Duration;

/// Classification of the shared browser-transfer root prior to using it.
enum RootState {
    /// Does not exist yet — the normal first-boot state.
    Absent,
    /// A private (0700, no group/other access), real directory owned by us.
    Safe,
    /// Exists but is unsafe to use (symlink, non-directory, or any
    /// group/other permission bit). Carries a human-readable reason.
    Unsafe(String),
}

/// Inspect the shared browser-transfer root WITHOUT following symlinks or
/// creating anything. Mitigates CWE-377 (insecure temp file/dir): on a shared
/// `$TMPDIR`, a local attacker can pre-create the predictable root path as a
/// symlink (so our `remove_dir_all` sweep deletes through it, or our uploads
/// write through it) or as a non-private directory (so they can read the
/// unencrypted uploads, or swap a per-request subdir for a symlink between
/// materialise and the SDK's open).
///
/// We require the root to be STRICTLY PRIVATE — `0700`, no group/other bits at
/// all. Merely "not writable by others" (`0755`) is insufficient: browser
/// uploads are written as plaintext under this root, so a world-*readable*
/// root would expose them to other local users. We only ever use a root we
/// created `0700` ourselves; anything else is rejected so the service fails
/// closed rather than writing secrets somewhere readable.
fn classify_root(root: &Path) -> RootState {
    let meta = match std::fs::symlink_metadata(root) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return RootState::Absent,
        Err(e) => return RootState::Unsafe(format!("cannot stat {root:?}: {e}")),
    };
    if meta.file_type().is_symlink() {
        return RootState::Unsafe(format!("{root:?} is a symlink"));
    }
    if !meta.is_dir() {
        return RootState::Unsafe(format!("{root:?} exists but is not a directory"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        // Reject anything we don't own. A local attacker could pre-create the
        // predictable root path as their OWN 0700 directory — the permission
        // check alone would accept it, then they could tamper with the
        // per-request subdirs inside. Only a root owned by our effective uid
        // is trustworthy.
        let our_euid = unsafe { libc::geteuid() };
        if meta.uid() != our_euid {
            return RootState::Unsafe(format!(
                "{root:?} is owned by uid {} but we are uid {our_euid}; refusing",
                meta.uid()
            ));
        }
        let mode = meta.permissions().mode();
        // Reject ANY group/other permission bit — the root must be 0700 so
        // uploads under it are neither readable nor tamperable by other users.
        if mode & 0o077 != 0 {
            return RootState::Unsafe(format!(
                "{root:?} is not private (mode {:o}); expected 0700",
                mode & 0o7777
            ));
        }
    }
    RootState::Safe
}

/// Ensure the shared browser-transfer root exists as a private directory we
/// own, returning an error if it exists but is unsafe.
///
/// The `Absent` branch creates the root with a NON-recursive `0700` create so
/// the operation fails (rather than silently succeeding) if a symlink or
/// directory was planted at the path between `classify_root` and here — the
/// classic create-time TOCTOU. A benign lost race (two concurrent first
/// uploads) surfaces as `AlreadyExists`, which we resolve by re-classifying:
/// proceed only if the winner created a private root, else fail closed.
pub(crate) fn ensure_private_root(root: &Path) -> std::io::Result<()> {
    match classify_root(root) {
        RootState::Safe => Ok(()),
        RootState::Unsafe(reason) => Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            format!("refusing insecure browser-transfer root: {reason}"),
        )),
        RootState::Absent => match create_private_dir_exclusive(root) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => match classify_root(root) {
                RootState::Safe => Ok(()),
                _ => Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    format!("browser-transfer root {root:?} appeared and is not private"),
                )),
            },
            Err(e) => Err(e),
        },
    }
}

/// Create a single directory with `0700` perms, failing if it already exists
/// (non-recursive; the parent `$TMPDIR` is assumed present). The exclusivity
/// is what makes root creation symlink-plant resistant.
pub(crate) fn create_private_dir_exclusive(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().mode(0o700).create(dir)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir(dir)
    }
}

/// Creates an empty file at `path`, which must not exist, private (`0600`) so a staged upload is
/// not readable by other local users even if the directories around it were somehow loosened.
pub(crate) fn create_private_file(path: &Path) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path).map(drop)
}

/// Sum the bytes of all payload files currently materialised under `root`
/// (one file per per-request subdir). Best-effort: unreadable entries are
/// skipped rather than failing the caller. Used to enforce the aggregate
/// disk cap before a new materialisation.
pub(crate) fn browser_transfer_root_bytes(root: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    for entry in entries.flatten() {
        let Ok(sub) = std::fs::read_dir(entry.path()) else {
            continue;
        };
        for file in sub.flatten() {
            if let Ok(meta) = file.metadata() {
                if meta.is_file() {
                    total = total.saturating_add(meta.len());
                }
            }
        }
    }
    total
}

/// One-shot, best-effort sweep of the shared browser-transfer temp root.
/// Removes any per-request subdirectory older than `TEMP_FILE_TTL` so the
/// service doesn't accumulate orphaned payloads across crash-restart
/// cycles. The per-request `schedule_temp_dir_cleanup` task is cancelled
/// when the process exits, so without this every crash before the 10-min
/// timer fires leaks the materialised file; over many crashes the leak
/// is unbounded in count. The 16 MiB per-file cap bounds per-file size
/// but not aggregate disk usage.
///
/// Intended to run once at binary startup. The function uses blocking
/// `std::fs` intentionally so it does not require a tokio runtime — the
/// current call site at `service/src/main.rs` runs inside
/// `#[tokio::main]` but before any other tasks are spawned, so the
/// blocking I/O does not park a worker that another task is waiting
/// on. Errors are logged but not propagated — a sweep failure must
/// not block service startup.
pub fn sweep_stale_browser_transfers(root: &BrowserTransferRoot) {
    sweep_browser_transfers_in(root.path(), TEMP_FILE_TTL);
}

/// Inner sweep that operates on an arbitrary root path. Split out so
/// tests can pass an isolated per-test directory rather than sharing
/// the production `$TMPDIR/citadel-browser-transfers/` root with
/// parallel test threads. Production callers go through
/// `sweep_stale_browser_transfers`.
fn sweep_browser_transfers_in(root: &Path, max_age: Duration) {
    // Refuse to sweep through a symlinked or world-writable root: a
    // `remove_dir_all` walk rooted at an attacker-controlled path could
    // delete unrelated files. The root only exists after the first upload,
    // so absent is the normal first-boot state and not worth logging.
    match classify_root(root) {
        RootState::Absent => return,
        RootState::Safe => {}
        RootState::Unsafe(reason) => {
            warn!(
                target: "citadel",
                "Browser-transfer sweep: refusing insecure root ({reason}); skipping"
            );
            return;
        }
    }
    let entries = match std::fs::read_dir(root) {
        Ok(entries) => entries,
        // Already handled NotFound via classify_root, but a TOCTOU removal
        // between the two calls is benign — nothing to sweep.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
        Err(e) => {
            warn!(
                target: "citadel",
                "Browser-transfer sweep: failed to read {:?}: {}", root, e
            );
            return;
        }
    };
    let mut removed = 0usize;
    for entry in entries.flatten() {
        // `modified()` is unsupported on a handful of exotic filesystems;
        // when unavailable, fall back to deleting the entry on the
        // assumption that "no timestamp" means "older than we can
        // measure", which is safe for stale-cleanup purposes.
        let is_stale = entry
            .metadata()
            .and_then(|m| m.modified())
            .map(|t| t.elapsed().unwrap_or_default() > max_age)
            .unwrap_or(true);
        if !is_stale {
            continue;
        }
        let path = entry.path();
        match std::fs::remove_dir_all(&path) {
            Ok(()) => removed += 1,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => warn!(
                target: "citadel",
                "Browser-transfer sweep: failed to remove {:?}: {}", path, e
            ),
        }
    }
    if removed > 0 {
        info!(
            target: "citadel",
            "Browser-transfer sweep removed {} stale request dir(s) under {:?}",
            removed, root
        );
    }
}

#[cfg(test)]
#[path = "private_root_tests.rs"]
mod tests;

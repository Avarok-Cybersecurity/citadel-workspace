//! One agent per store on this machine: an agent holds an exclusive lock on a file inside its
//! store from before the SDK opens the store until the process ends, and a second agent started
//! on the same store is refused, naming it.
//!
//! Two agents on one store lose accounts. Each opening sweeps the store for interrupted writes
//! (the SDK's `discard_interrupted_writes`), and a sweep cannot tell a write cut short by a crash
//! from one a live agent is making: it removed a running agent's in-flight account file on
//! Windows, and the account was gone. The lock makes the sweep's assumption true, that nothing
//! else writes the store it opens.
//!
//! The lock belongs to the open file, so the operating system lets it go when the process ends
//! however it ends: a crash, a kill, the updater's exit. A lock file left behind is not a lock.
//!
//! The in-page agent holds a Web Lock named for its store instead
//! (citadel-internal-service-wasm-agent's store_lock.rs).

use citadel_sdk::prelude::BackendType;
use std::fmt;
use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};

/// The lock file, inside the store, beside the format marker (`data_format::FORMAT_MARKER`). It
/// is taken after the format check, which reads an empty directory as a new store, and the
/// marker is written by then: the lock file never makes a new store look like an earlier one.
pub const STORE_LOCK_FILE: &str = ".citadel-agent.lock";

/// The store, held: dropping it, or the process ending, lets another agent open the store.
#[derive(Debug)]
pub struct StoreLock {
    _file: File,
}

#[derive(Debug)]
pub enum StoreLockError {
    /// Another agent holds the store.
    Held { store: PathBuf },
    /// The lock file could not be opened or locked; the store was not opened either.
    Unavailable {
        store: PathBuf,
        source: std::io::Error,
    },
}

impl fmt::Display for StoreLockError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Held { store } => write!(
                f,
                "Another Citadel agent is already running on the store at {}, so this one did \
                 not open it: two agents writing one store lose accounts. Stop the other agent, \
                 or point --data-dir or INTERNAL_SERVICE_DATA_DIR at a different folder.",
                store.display()
            ),
            Self::Unavailable { store, source } => write!(
                f,
                "The store at {} could not be locked for this agent ({source}), so it was not \
                 opened.",
                store.display()
            ),
        }
    }
}

impl std::error::Error for StoreLockError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Held { .. } => None,
            Self::Unavailable { source, .. } => Some(source),
        }
    }
}

impl StoreLock {
    /// `backend`'s store, held, when it is a directory on this machine: `None` for every other
    /// backend. Memory and remote databases are no directory a second agent here could sweep;
    /// a browser store is held by the page's Web Lock.
    pub fn hold(backend: &BackendType) -> Result<Option<Self>, StoreLockError> {
        match backend {
            BackendType::Filesystem(dir) => Self::hold_dir(Path::new(dir)).map(Some),
            _ => Ok(None),
        }
    }

    /// The store at `store`, held. The directory must already exist: the agent creates and
    /// checks it (owner-only, not a symlink) before this, and this creates nothing but the lock
    /// file.
    pub fn hold_dir(store: &Path) -> Result<Self, StoreLockError> {
        let unavailable = |source| StoreLockError::Unavailable {
            store: store.to_path_buf(),
            source,
        };
        let file = lock_file_options()
            .open(store.join(STORE_LOCK_FILE))
            .map_err(unavailable)?;
        match file.try_lock() {
            Ok(()) => Ok(Self { _file: file }),
            Err(TryLockError::WouldBlock) => Err(StoreLockError::Held {
                store: store.to_path_buf(),
            }),
            Err(TryLockError::Error(source)) => Err(unavailable(source)),
        }
    }
}

/// Created if missing, never truncated, owner-only, and never through a symlink planted at its
/// name (CWE-59).
fn lock_file_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    options
}

#[cfg(test)]
#[path = "store_lock_tests.rs"]
mod tests;

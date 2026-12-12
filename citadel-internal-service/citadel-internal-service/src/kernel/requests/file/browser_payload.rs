//! Removing a browser upload's payload (`FileSource::ByteContents` or a staged upload).
//!
//! The payload lives in its own request directory, and the room left for the next one counts
//! what is stored there -- so removing the directory is also what returns its bytes. It is
//! removed when its transfer ends: completed, failed, or refused before it began. A timer
//! (upload.rs) and the sweep at start remain, for a transfer that never ends (an offer nobody
//! answers) and for a crash.
//!
//! Before, only the timer removed it, so browser sends failed once about 256 MiB had been
//! sent in any rolling 10 minutes.

use crate::kernel::files::staged::StagedFile;
use crate::kernel::files::AgentFiles;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::Ratchet;
use std::path::{Path, PathBuf};

/// The request directory holding a materialised payload: the file's parent.
pub(crate) fn request_dir_of(payload: &Path) -> Option<PathBuf> {
    payload.parent().map(Path::to_path_buf)
}

/// Removes `dir` and everything in it; already gone is fine.
pub(crate) async fn remove_request_dir(files: &dyn AgentFiles, dir: &Path) {
    match files.remove_staged_dir(dir).await {
        Ok(()) => info!(target: "citadel", "Removed browser payload {:?}", dir),
        Err(e) => warn!(target: "citadel", "Failed to remove browser payload {:?}: {}", dir, e),
    }
}

/// Removes `dir` now, off the caller's path.
pub(crate) fn remove_request_dir_soon<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    dir: PathBuf,
) {
    // A store that keeps no files staged none.
    if let Ok(files) = this.files() {
        crate::rt::spawn(async move { remove_request_dir(files.as_ref(), &dir).await });
    }
}

/// Removes staged files that will not be sent, finished or not, off the caller's path.
pub(crate) fn discard_soon<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    staged: Vec<StagedFile>,
) {
    if staged.is_empty() {
        return;
    }
    if let Ok(files) = this.files() {
        crate::rt::spawn(async move {
            for file in staged {
                let dir = file.dir.clone();
                file.give_up().await;
                remove_request_dir(files.as_ref(), &dir).await;
            }
        });
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[cfg(test)]
mod tests {
    use super::{remove_request_dir, request_dir_of};
    use crate::kernel::files::host::HostFiles;
    use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
    use citadel_sdk::prelude::BackendType;
    use std::path::Path;

    #[test]
    fn the_request_dir_is_the_payload_s_parent() {
        let dir = request_dir_of(Path::new("/root/req-1/photo.png"));
        assert_eq!(dir.as_deref(), Some(Path::new("/root/req-1")));
    }

    #[tokio::test]
    async fn removal_takes_the_whole_request_dir_and_tolerates_absence() {
        let root = tempfile::tempdir().unwrap();
        let transfers = BrowserTransferRoot::at(root.path().to_path_buf());
        let files = HostFiles::new(transfers, &BackendType::InMemory);
        let dir = root.path().join("req-1");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("photo.png"), b"x").unwrap();
        remove_request_dir(&files, &dir).await;
        assert!(!dir.exists());
        remove_request_dir(&files, &dir).await;
    }
}

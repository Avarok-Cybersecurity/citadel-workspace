//! The one check every use of a recorded transfer makes before touching it: the recorded
//! path, canonicalised now, lies inside the SDK's transfer directory, opens without following
//! a link as a regular file, and is still the file that was recorded (requests/file/
//! file_identity.rs). Reading a chunk into the page (read_pulled.rs) and opening or revealing
//! a received file (received_action.rs) both go through `open_confined`, so neither can drift.

use super::file_identity::{is_reparse_point, open_no_follow, FileIdentity};
use std::fmt;
use std::fs::{File, Metadata};
use std::path::{Path, PathBuf};

/// A recorded file that passed every check, open.
pub(crate) struct Confined {
    /// The canonical path: no link, no `..`, inside the root.
    pub path: PathBuf,
    pub file: File,
    pub metadata: Metadata,
}

/// Why a file that is not the one recorded is not read.
pub(crate) const PULL_REPLACED: &str =
    "the pulled file was replaced after this session pulled it; pull it again (DownloadFile)";

/// Why a recorded file is not used.
#[derive(Debug)]
pub(crate) enum ConfinementError {
    RootUnavailable(std::io::Error),
    Missing(std::io::Error),
    Outside,
    Unopenable(std::io::Error),
    Unreadable(std::io::Error),
    NotRegular,
    Unidentifiable(std::io::Error),
    Replaced,
}

impl fmt::Display for ConfinementError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::RootUnavailable(e) => {
                write!(f, "the agent's transfer directory is unavailable: {e}")
            }
            Self::Missing(e) => write!(f, "the pulled file is gone: {e}"),
            Self::Outside => {
                f.write_str("the pulled file is outside the agent's transfer directory")
            }
            Self::Unopenable(e) => write!(f, "could not open the pulled file: {e}"),
            Self::Unreadable(e) => write!(f, "could not read the pulled file: {e}"),
            Self::NotRegular => f.write_str("the pulled file is not a regular file"),
            Self::Unidentifiable(e) => write!(f, "could not identify the pulled file: {e}"),
            Self::Replaced => f.write_str(PULL_REPLACED),
        }
    }
}

/// `saved`, opened, if it resolves to a regular file inside `root` that is still the file
/// `expected` identifies.
pub(crate) fn open_confined(
    root: &Path,
    saved: &Path,
    expected: &FileIdentity,
) -> Result<Confined, ConfinementError> {
    let root = root
        .canonicalize()
        .map_err(ConfinementError::RootUnavailable)?;
    let path = saved.canonicalize().map_err(ConfinementError::Missing)?;
    if !path.starts_with(&root) {
        return Err(ConfinementError::Outside);
    }
    let file = open_no_follow(&path).map_err(ConfinementError::Unopenable)?;
    let metadata = file.metadata().map_err(ConfinementError::Unreadable)?;
    if !metadata.is_file() || is_reparse_point(&metadata) {
        return Err(ConfinementError::NotRegular);
    }
    let opened = FileIdentity::of(&file).map_err(ConfinementError::Unidentifiable)?;
    if opened != *expected {
        return Err(ConfinementError::Replaced);
    }
    Ok(Confined {
        path,
        file,
        metadata,
    })
}

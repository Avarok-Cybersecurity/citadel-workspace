//! One record of the account's ledger of received files (received_files.rs), and its key.

use crate::kernel::pulled_reads::Recorded;
use crate::kernel::requests::file::file_identity::FileIdentity;
use citadel_internal_service_types::{LeaseHolder, ObjectId};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// The reserved LocalDB prefix of these records.
pub(crate) const RECEIVED_KEY_PREFIX: &str = "received:";
/// Between the path in a displaced record's key and the transfer that brought its file. No path
/// an agent saves under has it: a name's control characters are removed.
const DISPLACED: char = '\u{1f}';

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct ReceivedRecord {
    pub identity: FileIdentity,
    pub recorded_at_secs: u64,
    /// Absent from a record an older agent wrote.
    #[serde(default)]
    pub transfer: Option<ObjectId>,
    /// Absent from a record an older agent wrote: only the installed one kept files then, at the
    /// path in the key.
    #[serde(default)]
    pub place: Option<Place>,
}

/// Which agent holds a file, and where.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Place {
    pub holder: LeaseHolder,
    pub saved: PathBuf,
}

impl ReceivedRecord {
    pub fn holder(&self) -> LeaseHolder {
        self.place
            .as_ref()
            .map_or(LeaseHolder::InstalledAgent, |place| place.holder)
    }

    /// The file, received at `at`.
    pub fn file(self, at: &Path) -> Recorded {
        Recorded {
            saved: self.place.map_or(at.to_path_buf(), |place| place.saved),
            identity: self.identity,
            transfer: self.transfer,
        }
    }
}

/// The key of the file received from `sender` at `at`.
pub(super) fn key(sender: u64, at: &Path) -> String {
    format!("{RECEIVED_KEY_PREFIX}{sender}:{}", at.display())
}

/// The key of a file whose path a later one was received at: the two have the path in common, so
/// the transfer tells them apart.
pub(super) fn displaced_key(sender: u64, at: &Path, transfer: ObjectId) -> String {
    format!("{}{DISPLACED}{}", key(sender, at), transfer.0)
}

/// Who sent the file `key` is of, and the path it was received at.
pub(super) fn named_by(key: &str) -> Option<(u64, PathBuf)> {
    let rest = key.strip_prefix(RECEIVED_KEY_PREFIX)?;
    let (sender, path) = rest.split_once(':')?;
    let path = path.split(DISPLACED).next()?;
    Some((sender.parse().ok()?, PathBuf::from(path)))
}

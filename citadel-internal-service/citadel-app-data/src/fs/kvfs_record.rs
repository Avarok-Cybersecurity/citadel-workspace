//! How [`super::KvFs`] keeps an entry: its key and its record.

use crate::blob::{self, Sha};
use citadel_app_sdk_types::{encode, Bytes};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Contents up to this many bytes are in the file's record.
pub(super) const INLINE_BYTES: usize = 32 * 1024;
/// The longest key the hosts' stores take.
pub(super) const MAX_KEY_BYTES: usize = 256;
pub(super) const ENTRIES: &str = "fs/";
pub(super) const CHUNKS: &str = "fc/";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Record {
    pub len: u64,
    pub sha: Bytes,
    pub body: Body,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) enum Body {
    Inline(Bytes),
    Chunks { id: String },
}

pub(super) fn file_key(path: &Path) -> String {
    let text = path.to_str().unwrap_or_default();
    let (dir, name) = text.rsplit_once('/').unwrap_or(("", text));
    format!("{ENTRIES}{dir}//{name}")
}

pub(super) fn dir_key(path: &Path) -> String {
    file_key(path) + "/"
}

pub(super) fn is_root(path: &Path) -> bool {
    path.as_os_str().is_empty()
}

/// Unlike any id this path had before: it covers the version being replaced.
pub(super) fn chunk_id(path: &Path, hash: &Sha, replaced: Option<&Record>) -> String {
    let before = replaced.map(encode).unwrap_or_default();
    let name = path.to_str().unwrap_or_default();
    let of = [name.as_bytes(), &[0], hash, &before].concat();
    format!("{CHUNKS}{}", blob::hex(&blob::sha(&of)[..16]))
}

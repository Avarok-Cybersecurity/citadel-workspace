//! What a store must do to be a [`super::Filesystem`]: few operations, on paths it resolved.

use super::meta::{FileType, Metadata};
use super::tree;
use crate::{MaybeSend, MaybeSync};
use std::ffi::OsString;
use std::future::Future;
use std::io::Result;
use std::path::{Path, PathBuf};

/// Whether `store` may replace a file that is there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Create {
    OrReplace,
    /// `AlreadyExists` when anything has that path.
    New,
}

/// A handle; cloning it names the same files.
pub trait Backend: Clone + MaybeSend + MaybeSync + 'static {
    /// Whether several people write here, each on their own copy.
    const SHARED: bool = false;

    /// The path the other methods take, or why it is refused.
    fn resolve(&self, path: &Path) -> Result<PathBuf>;

    fn stat(&self, path: &Path) -> impl Future<Output = Result<Metadata>> + MaybeSend;

    fn load(&self, path: &Path) -> impl Future<Output = Result<Vec<u8>>> + MaybeSend;

    /// The whole file at once: a reader, and a restart after any cut-off, sees the old contents
    /// or the new, never a mix. The directory must exist.
    fn store(
        &self,
        path: &Path,
        bytes: &[u8],
        create: Create,
    ) -> impl Future<Output = Result<()>> + MaybeSend;

    /// One directory in one that exists; `AlreadyExists` when anything has that path.
    fn make_dir(&self, path: &Path) -> impl Future<Output = Result<()>> + MaybeSend;

    fn children(
        &self,
        dir: &Path,
    ) -> impl Future<Output = Result<Vec<(OsString, FileType)>>> + MaybeSend;

    fn unlink(&self, file: &Path) -> impl Future<Output = Result<()>> + MaybeSend;

    /// `DirectoryNotEmpty` unless it is empty.
    fn unlink_dir(&self, dir: &Path) -> impl Future<Output = Result<()>> + MaybeSend;

    /// `std::fs::rename`. Here: write the new, then remove the old, so a cut-off leaves both and
    /// loses neither. A store that can move in one step overrides it.
    fn relocate(&self, from: &Path, to: &Path) -> impl Future<Output = Result<()>> + MaybeSend {
        tree::relocate(self, from, to)
    }
}

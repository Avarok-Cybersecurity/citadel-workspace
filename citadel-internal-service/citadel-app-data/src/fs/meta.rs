//! What a filesystem says about an entry, with `std::fs`'s method names.

use super::path::within;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// A file or a directory. There are no links in a Citadel folder; on a disk a link is followed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileType {
    dir: bool,
}

impl FileType {
    pub(crate) const FILE: FileType = FileType { dir: false };
    pub(crate) const DIR: FileType = FileType { dir: true };

    pub fn is_dir(&self) -> bool {
        self.dir
    }
    pub fn is_file(&self) -> bool {
        !self.dir
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Metadata {
    kind: FileType,
    len: u64,
    modified: Option<SystemTime>,
}

impl Metadata {
    pub fn file(len: u64) -> Metadata {
        Metadata {
            kind: FileType::FILE,
            len,
            modified: None,
        }
    }

    pub fn dir() -> Metadata {
        Metadata {
            kind: FileType::DIR,
            len: 0,
            modified: None,
        }
    }

    pub fn modified_at(mut self, at: Option<SystemTime>) -> Metadata {
        self.modified = at;
        self
    }

    pub fn file_type(&self) -> FileType {
        self.kind
    }
    pub fn is_dir(&self) -> bool {
        self.kind.is_dir()
    }
    pub fn is_file(&self) -> bool {
        self.kind.is_file()
    }
    #[allow(clippy::len_without_is_empty)]
    pub fn len(&self) -> u64 {
        self.len
    }

    /// `Unsupported` in a Citadel app's folders: the host gives an app no clock.
    pub fn modified(&self) -> io::Result<SystemTime> {
        self.modified.ok_or_else(|| {
            io::Error::new(io::ErrorKind::Unsupported, "this folder records no times")
        })
    }
}

/// One child of a directory.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DirEntry {
    path: PathBuf,
    kind: FileType,
}

impl DirEntry {
    pub(crate) fn new(path: PathBuf, kind: FileType) -> DirEntry {
        DirEntry { path, kind }
    }

    /// The directory's path joined with the name: what the other functions take.
    pub fn path(&self) -> PathBuf {
        self.path.clone()
    }
    pub fn file_name(&self) -> OsString {
        self.path.file_name().unwrap_or_default().to_os_string()
    }
    pub fn file_type(&self) -> io::Result<FileType> {
        Ok(self.kind)
    }
}

/// A directory's children as they were when it was read, by name.
#[derive(Debug)]
pub struct ReadDir(std::vec::IntoIter<DirEntry>);

impl ReadDir {
    pub(crate) fn new(dir: &Path, mut children: Vec<(OsString, FileType)>) -> ReadDir {
        children.sort_by(|a, b| a.0.cmp(&b.0));
        let entry = |(name, kind): (OsString, FileType)| DirEntry::new(within(dir, name), kind);
        let entries: Vec<DirEntry> = children.into_iter().map(entry).collect();
        ReadDir(entries.into_iter())
    }
}

impl Iterator for ReadDir {
    type Item = io::Result<DirEntry>;

    fn next(&mut self) -> Option<Self::Item> {
        self.0.next().map(Ok)
    }
}

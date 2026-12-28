//! The real disk, for native programs: `std::fs`, with whole-file writes made atomic. Paths are
//! the operating system's own and nothing is sandboxed; a Citadel app never has this backend.
//! The calls block for as long as the disk does, as `std::fs`'s do.

use super::backend::{Backend, Create};
use super::meta::{FileType, Metadata};
use std::ffi::OsString;
use std::fs;
use std::io::{ErrorKind, Result, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Disk;

static WRITES: AtomicU64 = AtomicU64::new(0);

/// A name beside `target` that no other write uses.
fn beside(target: &Path) -> PathBuf {
    let n = WRITES.fetch_add(1, Ordering::Relaxed);
    let mut name = OsString::from(".");
    name.push(target.file_name().unwrap_or_default());
    name.push(format!(".{}-{n}.tmp", std::process::id()));
    target.with_file_name(name)
}

/// The new contents beside the file, on the disk, then renamed over it. A link is followed and
/// the file keeps its permissions, as with a write in place.
fn replace(path: &Path, bytes: &[u8]) -> Result<()> {
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let existing = match fs::metadata(&target) {
        Ok(m) if m.is_dir() => return Err(ErrorKind::IsADirectory.into()),
        Ok(m) => Some(m.permissions()),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let written = beside(&target);
    let result = write_new(&written, bytes, existing).and_then(|()| fs::rename(&written, &target));
    if result.is_err() {
        // The refusal is what matters; the piece beside the file may not even exist.
        let _ = fs::remove_file(&written);
        return result;
    }
    sync_dir(&target)
}

fn write_new(path: &Path, bytes: &[u8], permissions: Option<fs::Permissions>) -> Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    if let Some(permissions) = permissions {
        file.set_permissions(permissions)?;
    }
    file.write_all(bytes)?;
    file.sync_all()
}

/// The name itself on the disk, where a directory can be synced.
#[cfg(unix)]
fn sync_dir(file: &Path) -> Result<()> {
    let dir = file.parent().filter(|d| !d.as_os_str().is_empty());
    fs::File::open(dir.unwrap_or(Path::new(".")))?.sync_all()
}

#[cfg(not(unix))]
fn sync_dir(_file: &Path) -> Result<()> {
    Ok(())
}

impl Backend for Disk {
    fn resolve(&self, path: &Path) -> Result<PathBuf> {
        Ok(path.to_path_buf())
    }

    async fn stat(&self, path: &Path) -> Result<Metadata> {
        let m = fs::metadata(path)?;
        let entry = if m.is_dir() {
            Metadata::dir()
        } else {
            Metadata::file(m.len())
        };
        Ok(entry.modified_at(m.modified().ok()))
    }

    async fn load(&self, path: &Path) -> Result<Vec<u8>> {
        fs::read(path)
    }

    async fn store(&self, path: &Path, bytes: &[u8], create: Create) -> Result<()> {
        match create {
            Create::OrReplace => replace(path, bytes),
            Create::New => write_new(path, bytes, None),
        }
    }

    async fn make_dir(&self, path: &Path) -> Result<()> {
        fs::create_dir(path)
    }

    async fn children(&self, dir: &Path) -> Result<Vec<(OsString, FileType)>> {
        let child = |entry: Result<fs::DirEntry>| {
            let entry = entry?;
            let is_dir = entry.file_type()?.is_dir();
            let kind = if is_dir {
                FileType::DIR
            } else {
                FileType::FILE
            };
            Ok((entry.file_name(), kind))
        };
        fs::read_dir(dir)?.map(child).collect()
    }

    async fn unlink(&self, file: &Path) -> Result<()> {
        fs::remove_file(file)
    }

    async fn unlink_dir(&self, dir: &Path) -> Result<()> {
        fs::remove_dir(dir)
    }

    async fn relocate(&self, from: &Path, to: &Path) -> Result<()> {
        fs::rename(from, to)
    }
}
